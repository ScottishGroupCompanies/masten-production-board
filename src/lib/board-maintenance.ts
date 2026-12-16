import { randomUUID } from "crypto";
import { CUSTOM_FIELD_KIND, VERIFIED_ORDERS, parseStatus, type MaterialKind } from "@/data/board-schema";
import { isFilletFieldName, isFilletKind } from "./fillets";
import { isNewWorkOrdersAlias, isRedoAlias, isRemovedList, isRetiredEmptyColumn, REDO_LIST_NAME } from "./board-lists";
import { discontinuedStemSet } from "./discontinued";
import { all, run, transaction } from "./db";
import { removeUpload } from "./storage";
import { coerceStatus } from "./stock";

/**
 * Rename Jersey Reduce / Jersey Re-Do's to Re-do's without changing the list id,
 * so cards stay in the column. Safe to run more than once.
 */
export async function renameRedoList(): Promise<boolean> {
  const lists = await all<{ id: string; name: string }>("select id, name from lists");
  const current = lists.find((list) => list.name === REDO_LIST_NAME);
  const alias = lists.find((list) => isRedoAlias(list.name));
  if (!alias) return false;
  if (current && current.id !== alias.id) {
    await transaction(async (tx) => {
      await tx.run("update cards set list_id = ? where list_id = ?", [current.id, alias.id]);
      await tx.run("delete from lists where id = ?", [alias.id]);
    });
    return true;
  }
  await run("update lists set name = ? where id = ?", [REDO_LIST_NAME, alias.id]);
  return true;
}

/**
 * Rename New Work Orders to Verified Orders without changing the list id or
 * position, so cards stay in the column. A duplicate Verified Orders column is
 * folded into the original row. Safe to run more than once.
 */
export async function renameVerifiedOrdersList(): Promise<boolean> {
  const lists = await all<{ id: string; name: string }>("select id, name from lists");
  const alias = lists.find((list) => isNewWorkOrdersAlias(list.name));
  if (!alias) return false;
  const current = lists.find((list) => list.name === VERIFIED_ORDERS);
  if (current && current.id !== alias.id) {
    await transaction(async (tx) => {
      await tx.run("update cards set list_id = ? where list_id = ?", [alias.id, current.id]);
      await tx.run("delete from lists where id = ?", [current.id]);
      await tx.run("update lists set name = ? where id = ?", [VERIFIED_ORDERS, alias.id]);
    });
    console.log(`Renamed list "${alias.name}" to ${VERIFIED_ORDERS} (id ${alias.id}) and folded a duplicate column into it.`);
    return true;
  }
  await run("update lists set name = ? where id = ?", [VERIFIED_ORDERS, alias.id]);
  console.log(`Renamed list "${alias.name}" to ${VERIFIED_ORDERS} (id ${alias.id}).`);
  return true;
}

export type RetiredLists = { lists: string[]; cards: number };

export type KeptColumn = { name: string; cards: number };

export type EmptyColumnCleanup = { removed: string[]; kept: KeptColumn[] };

/**
 * Drop On Order Sheet, Verify Mat Before Ordering, and On Spreadsheet when
 * nobody has a card in them. A column that still has a card, including an
 * archived card, is left alone and named in the log. Cards and material rows
 * are not deleted.
 */
export async function removeEmptyRetiredColumns(options?: { logKept?: boolean }): Promise<EmptyColumnCleanup> {
  const logKept = options?.logKept !== false;
  const lists = await all<{ id: string; name: string }>("select id, name from lists");
  const retired = lists.filter((list) => isRetiredEmptyColumn(list.name));
  if (!retired.length) return { removed: [], kept: [] };

  const removed: string[] = [];
  const kept: KeptColumn[] = [];
  for (const list of retired) {
    const outcome = await transaction(async (tx) => {
      const rows = await tx.all<{ n: number | bigint }>("select count(*) as n from cards where list_id = ?", [list.id]);
      const cards = Number(rows[0]?.n ?? 0);
      if (cards > 0) return { cards };
      await tx.run(
        "delete from lists where id = ? and not exists (select 1 from cards where cards.list_id = lists.id)",
        [list.id],
      );
      const still = await tx.all<{ id: string }>("select id from lists where id = ?", [list.id]);
      if (still[0]) {
        const again = await tx.all<{ n: number | bigint }>("select count(*) as n from cards where list_id = ?", [list.id]);
        return { cards: Math.max(1, Number(again[0]?.n ?? 0)) };
      }
      await tx.run(
        `insert into meta (key, value) values (?, ?)
         on conflict(key) do update set value = excluded.value`,
        ["board_revision", randomUUID()],
      );
      return { cards: 0 };
    });
    if (outcome.cards > 0) kept.push({ name: list.name, cards: outcome.cards });
    else removed.push(list.name);
  }
  if (removed.length) console.log(`Removed empty columns: ${removed.join(", ")}`);
  if (logKept) {
    for (const column of kept) {
      console.log(`Left column "${column.name}" in place because it has ${column.cards} card(s).`);
    }
  }
  return { removed, kept };
}

/**
 * Delete only the six unused lists and the cards that are in them.
 * Other lists and their cards are not read for deletion.
 */
export async function removeUnusedLists(): Promise<RetiredLists> {
  const lists = await all<{ id: string; name: string }>("select id, name from lists");
  const doomed = lists.filter((list) => isRemovedList(list.name));
  if (!doomed.length) return { lists: [], cards: 0 };

  const removedNames: string[] = [];
  let cards = 0;
  for (const list of doomed) {
    const rows = await all<{ id: string }>("select id from cards where list_id = ?", [list.id]);
    const ids = rows.map((row) => row.id);
    const files: { storage_key: string }[] = [];
    for (const id of ids) {
      const stored = await all<{ storage_key: string }>("select storage_key from attachments where card_id = ?", [id]);
      files.push(...stored);
    }
    await transaction(async (tx) => {
      for (const id of ids) {
        await tx.run("delete from checklist_items where checklist_id in (select id from checklists where card_id = ?)", [id]);
        await tx.run("delete from checklists where card_id = ?", [id]);
        await tx.run("delete from activity where card_id = ?", [id]);
        await tx.run("delete from notes where card_id = ?", [id]);
        await tx.run("delete from attachments where card_id = ?", [id]);
        await tx.run("delete from material_lines where card_id = ?", [id]);
        await tx.run("delete from card_field_values where card_id = ?", [id]);
        await tx.run("delete from card_labels where card_id = ?", [id]);
        await tx.run("delete from card_assignees where card_id = ?", [id]);
        await tx.run("delete from cards where id = ?", [id]);
      }
      await tx.run("delete from lists where id = ?", [list.id]);
      await tx.run(
        `insert into meta (key, value) values (?, ?)
         on conflict(key) do update set value = excluded.value`,
        ["board_revision", randomUUID()],
      );
    });
    for (const file of files) {
      try {
        await removeUpload(file.storage_key);
      } catch (error) {
        console.error(`Could not delete attachment ${file.storage_key}`, error);
      }
    }
    removedNames.push(list.name);
    cards += ids.length;
  }
  if (removedNames.length) {
    console.log(`Retired unused lists (${cards} cards deleted): ${removedNames.join(", ")}`);
  }
  return { lists: removedNames, cards };
}

const PACK_ORDERING = [
  "not_in_stock",
  "ordered",
  "on_order_sheet",
  "on_spreadsheet",
  "order_after_stretch",
  "mill_moulding",
  "backorder",
];

/** Glass and foam are shop pack stock. They are never left as To Order or Order Placed. */
export async function normalizePackMaterials(): Promise<number> {
  const marks = PACK_ORDERING.map(() => "?").join(", ");
  const rows = await all<{ id: string }>(
    `select id from material_lines where kind in ('glazing', 'backing') and stock_status in (${marks})`,
    PACK_ORDERING,
  );
  if (!rows.length) return 0;
  await transaction(async (tx) => {
    await tx.run(
      `update material_lines set stock_status = 'in_stock' where kind in ('glazing', 'backing') and stock_status in (${marks})`,
      PACK_ORDERING,
    );
  });
  return rows.length;
}

/**
 * Copy each material's Shop Status into the single material status, then clear
 * the shop-status value. Shop status wins over the older inventory status.
 * Glass, foam, and discontinued rules still apply. Safe to run again.
 */
export async function mergeShopStatuses(): Promise<{ updated: number; created: number }> {
  const fields = await all<{ id: string; name: string }>("select id, name from custom_fields");
  const materialFields = fields.filter((field) => {
    const kind = CUSTOM_FIELD_KIND[field.name];
    return kind && kind !== "art" && kind !== "quantity";
  });
  if (!materialFields.length) return { updated: 0, created: 0 };
  const ids = materialFields.map((field) => field.id);
  const kindByField = new Map(materialFields.map((field) => [field.id, CUSTOM_FIELD_KIND[field.name] as MaterialKind]));
  const values = await all<{ card_id: string; field_id: string; option_label: string }>(
    `select card_id, field_id, option_label from card_field_values where field_id in (${ids.map(() => "?").join(", ")})`,
    ids,
  );
  if (!values.length) return { updated: 0, created: 0 };
  const stems = await discontinuedStemSet();
  let updated = 0;
  let created = 0;
  await transaction(async (tx) => {
    for (const value of values) {
      const kind = kindByField.get(value.field_id);
      const status = parseStatus(value.option_label);
      if (!kind || !status) continue;
      const lines = await tx.all<{ id: string; item_code: string; stock_status: string }>(
        "select id, item_code, stock_status from material_lines where card_id = ? and kind = ?",
        [value.card_id, kind],
      );
      if (!lines.length) {
        const position = await tx.all<{ position: number }>(
          "select coalesce(max(position), -1) as position from material_lines where card_id = ?",
          [value.card_id],
        );
        const next = coerceStatus(kind, "Unspecified", status, stems);
        await tx.run(
          "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, '', ?)",
          [randomUUID(), value.card_id, Number(position[0]?.position ?? -1) + 1, kind, "Unspecified", next],
        );
        created += 1;
      } else {
        for (const line of lines) {
          const next = coerceStatus(kind, line.item_code, status, stems);
          if (next === line.stock_status) continue;
          await tx.run("update material_lines set stock_status = ? where id = ?", [next, line.id]);
          updated += 1;
        }
      }
      await tx.run("delete from card_field_values where card_id = ? and field_id = ?", [value.card_id, value.field_id]);
      await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), value.card_id]);
    }
  });
  if (updated || created) console.log(`Merged shop status into material status (${updated} updated, ${created} lines added).`);
  return { updated, created };
}

/** Stored spellings that parseKind maps to fillet, other than the canonical kind. */
const FILLET_KIND_ALIASES = ["fillets", "fillet(s)"];

/**
 * Fillets are material rows of kind fillet. Rename alias kinds, and turn a
 * leftover Fillet(s) field into a row when one does not exist yet.
 * Safe to run again. Only alias kinds are read, so this does not pull every
 * material line back from D1 when the rows are already kind fillet.
 */
export async function foldFilletsIntoMaterials(): Promise<{ renamed: number; created: number }> {
  const marks = FILLET_KIND_ALIASES.map(() => "?").join(", ");
  const aliases = await all<{ id: string; kind: string }>(
    `select id, kind from material_lines where lower(trim(kind)) in (${marks})`,
    FILLET_KIND_ALIASES,
  );
  const rename = aliases.filter((row) => row.kind !== "fillet" && isFilletKind(row.kind));
  const fields = await all<{ id: string; name: string }>("select id, name from custom_fields");
  const filletFields = fields.filter((field) => isFilletFieldName(field.name));
  const values = filletFields.length
    ? await all<{ card_id: string; field_id: string; option_label: string }>(
        `select card_id, field_id, option_label from card_field_values where field_id in (${filletFields.map(() => "?").join(", ")})`,
        filletFields.map((field) => field.id),
      )
    : [];
  if (!rename.length && !values.length) return { renamed: 0, created: 0 };
  let created = 0;
  await transaction(async (tx) => {
    for (const row of rename) {
      await tx.run("update material_lines set kind = 'fillet' where id = ?", [row.id]);
    }
    for (const value of values) {
      const label = value.option_label.trim();
      const status = label ? parseStatus(label) : null;
      const existing = await tx.all<{ id: string }>(
        "select id from material_lines where card_id = ? and kind = 'fillet'",
        [value.card_id],
      );
      if (!existing.length && label) {
        const position = await tx.all<{ position: number }>(
          "select coalesce(max(position), -1) as position from material_lines where card_id = ?",
          [value.card_id],
        );
        await tx.run(
          "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, 'fillet', ?, '', ?)",
          [
            randomUUID(),
            value.card_id,
            Number(position[0]?.position ?? -1) + 1,
            status ? "Unspecified" : label,
            status ?? "needs_human_check",
          ],
        );
        created += 1;
      }
      await tx.run("delete from card_field_values where card_id = ? and field_id = ?", [value.card_id, value.field_id]);
    }
  });
  if (rename.length || created) console.log(`Folded fillets into material rows (${rename.length} renamed, ${created} added).`);
  return { renamed: rename.length, created };
}

/**
 * The status id stays `ordered`. Older rows that stored the label "On Order"
 * (or order_placed) are rewritten to that id. "On Order Sheet" is a different status and is left alone.
 * Safe to run again.
 */
export async function canonicalizeOrderPlacedStatus(): Promise<number> {
  const labels = ["On Order", "on order", "on_order", "ON_ORDER", "Order Placed", "order placed", "order_placed"];
  const marks = labels.map(() => "?").join(", ");
  const stock = await all<{ n: number | bigint }>(
    `select count(*) as n from material_lines where stock_status in (${marks}) or prior_status in (${marks})`,
    [...labels, ...labels],
  );
  const count = Number(stock[0]?.n ?? 0);
  if (!count) return 0;
  await transaction(async (tx) => {
    await tx.run(`update material_lines set stock_status = 'ordered' where stock_status in (${marks})`, labels);
    await tx.run(`update material_lines set prior_status = 'ordered' where prior_status in (${marks})`, labels);
  });
  console.log(`Renamed stored On Order labels to the Order Placed status (${count} lines).`);
  return count;
}

/** The Production checklist is no longer part of a card. */
export async function removeProductionChecklists(): Promise<number> {
  const lists = await all<{ id: string }>(
    `select checklists.id from checklists
     join cards on cards.id = checklists.card_id
     where checklists.title = ? and coalesce(cards.origin, 'live') != 'trello'`,
    ["Production"],
  );
  if (!lists.length) return 0;
  await transaction(async (tx) => {
    await tx.run(
      `delete from checklist_items where checklist_id in (
         select checklists.id from checklists
         join cards on cards.id = checklists.card_id
         where checklists.title = ? and coalesce(cards.origin, 'live') != 'trello'
       )`,
      ["Production"],
    );
    await tx.run(
      `delete from checklists where title = ? and card_id in (
         select id from cards where coalesce(origin, 'live') != 'trello'
       )`,
      ["Production"],
    );
  });
  return lists.length;
}
