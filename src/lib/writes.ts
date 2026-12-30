import { randomUUID } from "crypto";
import { CUSTOM_FIELDS, kindLabel, parseKind, parseStatus, statusLabel, type MaterialKind, type StockStatus } from "@/data/board-schema";
import type { Actor, CardInput } from "./board-types";
import { CardError } from "./board-types";
import { storedShopDate } from "./card-dates";
import { tidyContact } from "./contact";
import { resolveStoredPhones } from "./phones";
import { discontinuedStemSet } from "./discontinued";
import { all, get, run, transaction, type Tx } from "./db";
import { describeAttachment, DIRECT_UPLOAD_MAX_BYTES } from "./attachment-policy";
import { isOrderPdf, pdfFilename } from "./pdf";
import { isStoredPdf, previousOrderPdfs } from "./order-pdf";
import { assertStorageKey, removeUpload, safeFilename, saveUpload } from "./storage";
import { formatStamp } from "./format";
import { ORDER_PLACED, NEW_WORK_ORDERS, placementDecision, placementNote } from "./order-placement";
import { applyInvoiceNumbering } from "./invoice-numbering";
import { recordLifesaverListChange } from "./lifesaver-sync";
import { COMPLETED_LIST_NAME, canonicalListName } from "./board-lists";
import { recordListChangeForCounter } from "./completed-counter";
import { isPullableKind, pullItemKey } from "./in-stock";
import { coerceStatus, defaultStatusFor, descriptionSaysDiscontinued, discontinuedStems, FRAME_KINDS, resolveDimensions } from "./stock";
import { shopMoveNote, shopMoveTarget } from "./shop-move";

async function activity(tx: Tx, cardId: string, actor: Actor, kind: string, summary: string) {
  await tx.run(
    "insert into activity (id, card_id, actor_name, actor_user_id, kind, summary, created_at) values (?, ?, ?, ?, ?, ?, ?)",
    [randomUUID(), cardId, actor.name, actor.userId, kind, summary, new Date().toISOString()],
  );
}

function isUnique(error: unknown) {
  return String(error).toLowerCase().includes("unique");
}

export function normalizeMaterials(
  lines: { kind: string; itemCode: string; vendor?: string; stockStatus?: string; shopStatus?: string; description?: string }[] | undefined,
  ensureDefaults: boolean,
  stems: Set<string> = new Set(),
) {
  const parsed = (lines ?? []).map((line) => {
    const kind = parseKind(line.kind);
    if (!kind) throw new CardError(`Unknown material kind "${line.kind}".`);
    const chosen = line.stockStatus || line.shopStatus;
    const stockStatus = chosen ? parseStatus(chosen) : null;
    if (chosen && !stockStatus) throw new CardError(`Unknown stock status "${chosen}".`);
    const status: StockStatus = stockStatus ?? defaultStatusFor(kind);
    const itemCode = line.itemCode.trim();
    const discontinued = descriptionSaysDiscontinued(line.description);
    const lineStems = discontinued ? new Set([...stems, ...discontinuedStems([itemCode])]) : stems;
    return {
      kind,
      itemCode,
      vendor: (line.vendor ?? "").trim(),
      description: (line.description ?? "").trim(),
      stockStatus: coerceStatus(kind, itemCode, status, lineStems),
      recordDiscontinued: discontinued,
    };
  });
  if (ensureDefaults && !parsed.some((line) => line.kind === "frame")) {
    parsed.unshift({ kind: "frame", itemCode: "Unspecified", vendor: "", description: "", stockStatus: "not_in_stock", recordDiscontinued: false });
  }
  if (ensureDefaults && !parsed.some((line) => line.kind === "glazing")) {
    parsed.push({ kind: "glazing", itemCode: "Unspecified", vendor: "", description: "", stockStatus: "in_stock", recordDiscontinued: false });
  }
  for (const line of parsed) {
    if (!line.itemCode) throw new CardError("Every material line needs an item code.");
  }
  return parsed;
}

async function resolveList(tx: Tx, listName?: string, listId?: string) {
  if (listId) {
    const row = await tx.all<{ id: string; name: string }>("select id, name from lists where id = ?", [listId]);
    if (!row[0]) throw new CardError("That list does not exist.", 404);
    return row[0];
  }
  const name = canonicalListName(listName || NEW_WORK_ORDERS);
  const row = await tx.all<{ id: string; name: string }>("select id, name from lists where name = ?", [name]);
  if (!row[0]) {
    const names = await tx.all<{ name: string }>("select name from lists order by position");
    throw new CardError(`Unknown list "${name}". Lists: ${names.map((item) => item.name).join(", ")}`);
  }
  return row[0];
}

async function resolveLabels(tx: Tx, names: string[] | undefined) {
  if (!names) return null;
  const ids: string[] = [];
  for (const name of names) {
    const rows = await tx.all<{ id: string }>("select id from labels where lower(name) = lower(?)", [name]);
    if (!rows[0]) throw new CardError(`Unknown label "${name}".`);
    ids.push(rows[0].id);
  }
  return ids;
}

async function resolveAssignees(tx: Tx, emails: string[] | undefined) {
  if (!emails) return null;
  const ids: string[] = [];
  for (const email of emails) {
    const rows = await tx.all<{ id: string }>("select id from users where email = ?", [email.trim().toLowerCase()]);
    if (!rows[0]) throw new CardError(`Unknown assignee "${email}".`);
    ids.push(rows[0].id);
  }
  return ids;
}

async function resolveFields(tx: Tx, values: Record<string, string> | undefined) {
  if (!values) return null;
  const pairs: { fieldId: string; label: string }[] = [];
  for (const [name, label] of Object.entries(values)) {
    const fields = await tx.all<{ id: string }>("select id from custom_fields where name = ?", [name]);
    if (!fields[0]) throw new CardError(`Unknown custom field "${name}".`);
    const definition = CUSTOM_FIELDS.find((field) => field.name === name);
    if (definition?.type === "number") {
      if (label && !/^\d+(\.\d+)?$/.test(label)) throw new CardError(`${name} must be a number.`);
    } else if (label) {
      const option = await tx.all<{ label: string }>(
        "select label from custom_field_options where field_id = ? and label = ?",
        [fields[0].id, label],
      );
      if (!option[0]) {
        const allowed = definition?.options ?? [];
        throw new CardError(`"${label}" is not an option for ${name}. Options: ${allowed.join(", ")}`);
      }
    }
    pairs.push({ fieldId: fields[0].id, label });
  }
  return pairs;
}

async function writeChildren(
  tx: Tx,
  cardId: string,
  labels: string[] | null,
  assignees: string[] | null,
  fields: { fieldId: string; label: string }[] | null,
  materials: { kind: MaterialKind; itemCode: string; vendor: string; stockStatus: StockStatus; description?: string }[] | null,
) {
  if (labels) {
    await tx.run("delete from card_labels where card_id = ?", [cardId]);
    for (const labelId of labels) await tx.run("insert into card_labels (card_id, label_id) values (?, ?)", [cardId, labelId]);
  }
  if (assignees) {
    await tx.run("delete from card_assignees where card_id = ?", [cardId]);
    for (const userId of assignees) await tx.run("insert into card_assignees (card_id, user_id) values (?, ?)", [cardId, userId]);
  }
  if (fields) {
    for (const field of fields) {
      await tx.run("delete from card_field_values where card_id = ? and field_id = ?", [cardId, field.fieldId]);
      if (field.label) {
        await tx.run("insert into card_field_values (card_id, field_id, option_label) values (?, ?, ?)", [cardId, field.fieldId, field.label]);
      }
    }
  }
  if (materials) {
    const previous = await tx.all<{ kind: string; item_code: string; description: string; metal_override: number | null }>(
      "select kind, item_code, description, metal_override from material_lines where card_id = ?",
      [cardId],
    );
    await tx.run("delete from material_lines where card_id = ?", [cardId]);
    for (const [index, line] of materials.entries()) {
      const matchIndex = previous.findIndex((row) => row.kind === line.kind && row.item_code === line.itemCode);
      const match = matchIndex >= 0 ? previous.splice(matchIndex, 1)[0] : undefined;
      await tx.run(
        "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status, description, metal_override) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          randomUUID(),
          cardId,
          index,
          line.kind,
          line.itemCode,
          line.vendor,
          line.stockStatus,
          line.description || match?.description || "",
          match?.metal_override ?? null,
        ],
      );
    }
  }
}

function contactFields(
  input: CardInput,
  existing?: { phone: string; cell: string; home: string; work: string; email: string; additional: string },
) {
  const phones = resolveStoredPhones(
    input,
    existing ? { phone: existing.phone, cell: existing.cell, home: existing.home, work: existing.work } : undefined,
  );
  const email = input.email === undefined ? (existing?.email ?? "") : input.email.trim();
  const additional = input.additionalContact === undefined ? (existing?.additional ?? "") : input.additionalContact;
  return { ...phones, ...tidyContact(additional, [phones.phone, phones.cell, phones.home, phones.work], email) };
}

async function rememberDiscontinued(lines: { itemCode: string; recordDiscontinued: boolean }[]) {
  const codes = lines.filter((line) => line.recordDiscontinued).map((line) => line.itemCode);
  if (!codes.length) return;
  const { replaceDiscontinued } = await import("./discontinued");
  await replaceDiscontinued(codes.map((code) => ({ code, note: "From material description" })), "add");
}

export async function createWorkCard(input: CardInput, actor: Actor) {
  const workOrder = input.workOrderNumber?.trim() || null;
  const pieceIndex = workOrder ? input.pieceIndex || 1 : null;
  try {
    const created = await transaction(async (tx) => {
      const list = await resolveList(tx, input.listName, input.listId);
      const pieceCount = workOrder ? input.pieceCount || 1 : null;
      const id = randomUUID();
      const now = new Date().toISOString();
      const positionRow = await tx.all<{ position: number }>("select coalesce(max(position), -1000) as position from cards where list_id = ?", [list.id]);
      const labels = await resolveLabels(tx, input.labelNames);
      const assignees = await resolveAssignees(tx, input.assigneeEmails);
      const fields = await resolveFields(tx, input.customFields);
      const stems = await discontinuedStemSet();
      const materials = normalizeMaterials(input.materials, input.ensureDefaults ?? Boolean(workOrder), stems);
      const contact = contactFields(input);
      const size = resolveDimensions({
        size: input.size,
        dimensions: input.dimensions,
        artDescription: input.artDescription,
      });
      await tx.run(
        `insert into cards (
          id, list_id, position, archived, customer_name, phone, phone_cell, phone_home, phone_work, email, work_order_number, invoice_number,
          piece_index, piece_count, size, due_date, start_date, shared_mats, art_description, art_location,
          art_condition, connected_orders, additional_contact, customer_record_id, sb_mat, created_at, updated_at
        ) values (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, list.id, Number(positionRow[0]?.position ?? 0) + 1000, input.customerName.trim(), contact.phone, contact.cell, contact.home, contact.work, contact.email,
          workOrder, input.invoiceNumber?.trim() || null, pieceIndex, pieceCount, size,
          input.dueDate || null, input.startDate || shopDateDefault(input.startDate), input.sharedMats ?? "",
          input.artDescription ?? "", input.artLocation ?? "", input.artCondition ?? "", input.connectedOrders ?? "",
          contact.additional, input.customerRecordId || null, input.sbMat ? 1 : 0, now, now,
        ],
      );
      await writeChildren(tx, id, labels, assignees, fields, materials);
      if (list.name === COMPLETED_LIST_NAME) {
        await recordLifesaverListChange(tx, { cardId: id, fromList: "", toList: list.name });
      }
      await recordListChangeForCounter(tx, { cardId: id, fromList: "", toList: list.name });
      await activity(tx, id, actor, "created", `${actor.name} created this card in ${list.name}.`);
      await applyInvoiceNumbering(tx, input.invoiceNumber?.trim() || null);
      return { id, listName: list.name, pieceIndex, materials };
    });
    await rememberDiscontinued(created.materials);
    return { id: created.id, listName: created.listName, pieceIndex: created.pieceIndex };
  } catch (error) {
    if (isUnique(error)) throw new CardError(`Work order ${workOrder} piece ${pieceIndex} already exists.`);
    throw error;
  }
}

function shopDateDefault(value: string | null | undefined) {
  return value || null;
}

export async function setCardSbMat(id: string, sbMat: boolean, actor: Actor) {
  const card = await get<{ id: string; customer_name: string }>("select id, customer_name from cards where id = ?", [id]);
  if (!card) throw new CardError("Card not found.", 404);
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run("update cards set sb_mat = ?, updated_at = ? where id = ?", [sbMat ? 1 : 0, now, id]);
    await activity(
      tx,
      id,
      actor,
      "updated",
      sbMat ? `${actor.name} marked an SB Mat charge on this order.` : `${actor.name} cleared the SB Mat charge on this order.`,
    );
  });
}

/** Write start and due dates without touching the rest of the card. */
export async function updateCardDates(
  id: string,
  input: { dueDate?: string | null; startDate?: string | null },
  actor: Actor,
) {
  const due = input.dueDate === undefined ? undefined : storedShopDate(input.dueDate);
  const start = input.startDate === undefined ? undefined : storedShopDate(input.startDate);
  if (due === undefined && start === undefined) return;

  await transaction(async (tx) => {
    const rows = await tx.all<{ due_date: string | null; start_date: string | null }>(
      "select due_date, start_date from cards where id = ?",
      [id],
    );
    const card = rows[0];
    if (!card) throw new CardError("Card not found.", 404);
    const sets: string[] = [];
    const params: (string | null)[] = [];
    const changes: string[] = [];
    if (due !== undefined && due !== card.due_date) {
      sets.push("due_date = ?");
      params.push(due);
      changes.push("due date");
    }
    if (start !== undefined && start !== card.start_date) {
      sets.push("start_date = ?");
      params.push(start);
      changes.push("start date");
    }
    if (!sets.length) return;
    const now = new Date().toISOString();
    sets.push("updated_at = ?");
    params.push(now, id);
    await tx.run(`update cards set ${sets.join(", ")} where id = ?`, params);
    await activity(tx, id, actor, "updated", `${actor.name} updated ${changes.join(", ")}.`);
  });
}

export async function updateWorkCard(id: string, input: CardInput, actor: Actor) {
  let reportedOrder: string | null = null;
  let reportedPiece: number | null = null;
  try {
    const updated = await transaction(async (tx) => {
      const current = await tx.all<{
        list_id: string; list_name: string; customer_name: string; phone: string; phone_cell: string; phone_home: string; phone_work: string; email: string; work_order_number: string | null;
        invoice_number: string | null; piece_index: number | null; piece_count: number | null; size: string;
        due_date: string | null; start_date: string | null; shared_mats: string; art_description: string;
        art_location: string; art_condition: string; connected_orders: string; additional_contact: string;
        customer_record_id: string | null; sb_mat: number | null;
      }>(
        "select cards.*, lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.id = ?",
        [id],
      );
      const card = current[0];
      if (!card) throw new CardError("Card not found.", 404);
      let listId = card.list_id;
      let listName = card.list_name;
      let movedFrom: string | null = null;
      if (input.forceList && (input.listName || input.listId)) {
        const list = await resolveList(tx, input.listName, input.listId);
        if (list.id !== card.list_id) {
          listId = list.id;
          listName = list.name;
          movedFrom = card.list_name;
        }
      }
      const labels = await resolveLabels(tx, input.labelNames);
      const assignees = await resolveAssignees(tx, input.assigneeEmails);
      const fields = await resolveFields(tx, input.customFields);
      const stems = await discontinuedStemSet();
      const materials = input.replaceMaterials || input.materials ? normalizeMaterials(input.materials, false, stems) : null;
      const workOrder = input.workOrderNumber === undefined ? card.work_order_number : input.workOrderNumber?.trim() || null;
      let pieceIndex = workOrder ? input.pieceIndex || card.piece_index || 1 : null;
      const pieceCount = workOrder ? input.pieceCount || card.piece_count || 1 : null;
      if (workOrder && pieceIndex != null && Number(pieceIndex) !== Number(card.piece_index)) {
        const clash = await tx.all<{ id: string }>(
          "select id from cards where work_order_number = ? and piece_index = ? and id != ?",
          [workOrder, pieceIndex, id],
        );
        if (clash.length) pieceIndex = card.piece_index;
      }
      const nextInvoice = input.invoiceNumber === undefined ? card.invoice_number : input.invoiceNumber?.trim() || null;
      const dueDate = input.dueDate === undefined ? card.due_date : input.dueDate || null;
      const contact = contactFields(input, {
        phone: card.phone,
        cell: card.phone_cell ?? "",
        home: card.phone_home ?? "",
        work: card.phone_work ?? "",
        email: card.email ?? "",
        additional: card.additional_contact,
      });
      const size =
        (input.dimensions && input.dimensions.trim()) || (input.size && input.size.trim())
          ? resolveDimensions({ size: input.size, dimensions: input.dimensions })
          : card.size || resolveDimensions({ artDescription: input.artDescription ?? card.art_description });
      reportedOrder = workOrder;
      reportedPiece = pieceIndex;
      if (movedFrom) await activity(tx, id, actor, "moved", `${actor.name} moved this from ${movedFrom} to ${listName}.`);
      await tx.run(
        `update cards set list_id = ?, customer_name = ?, phone = ?, phone_cell = ?, phone_home = ?, phone_work = ?, email = ?, work_order_number = ?, invoice_number = ?,
         piece_index = ?, piece_count = ?, size = ?, due_date = ?, start_date = ?, shared_mats = ?, art_description = ?,
         art_location = ?, art_condition = ?, connected_orders = ?, additional_contact = ?, customer_record_id = ?, sb_mat = ?, updated_at = ?
         where id = ?`,
        [
          listId, input.customerName.trim(), contact.phone, contact.cell, contact.home, contact.work, contact.email, workOrder,
          nextInvoice,
          pieceIndex, pieceCount, size, dueDate,
          input.startDate === undefined ? card.start_date : input.startDate || null,
          input.sharedMats ?? card.shared_mats, input.artDescription ?? card.art_description,
          input.artLocation ?? card.art_location, input.artCondition ?? card.art_condition,
          input.connectedOrders ?? card.connected_orders, contact.additional,
          input.customerRecordId === undefined ? card.customer_record_id : input.customerRecordId || null,
          input.sbMat === undefined ? Number(card.sb_mat ?? 0) : input.sbMat ? 1 : 0,
          new Date().toISOString(), id,
        ],
      );
      await writeChildren(tx, id, labels, assignees, fields, materials);
      const changes: string[] = [];
      if (input.customerName.trim() !== card.customer_name) changes.push("customer");
      if (dueDate !== card.due_date) changes.push("due date");
      if (size !== card.size) changes.push("size");
      if (input.artDescription !== undefined && input.artDescription !== card.art_description) changes.push("art description");
      if (input.artLocation !== undefined && input.artLocation !== card.art_location) changes.push("art location");
      if (input.materials) changes.push("materials");
      if (input.labelNames) changes.push("labels");
      if (input.customFields) changes.push("custom fields");
      if (changes.length) await activity(tx, id, actor, "updated", `${actor.name} updated ${changes.join(", ")}.`);
      if (movedFrom) {
        await recordLifesaverListChange(tx, { cardId: id, fromList: movedFrom, toList: listName });
        await recordListChangeForCounter(tx, { cardId: id, fromList: movedFrom, toList: listName });
      }
      if (input.claimLive) {
        await tx.run("update cards set origin = 'live' where id = ? and origin = 'trello'", [id]);
      }
      await applyInvoiceNumbering(tx, nextInvoice);
      if (card.invoice_number && card.invoice_number !== nextInvoice) await applyInvoiceNumbering(tx, card.invoice_number);
      return { listName, pieceIndex, materials };
    });
    if (updated.materials) await rememberDiscontinued(updated.materials);
    return { listName: updated.listName, pieceIndex: updated.pieceIndex };
  } catch (error) {
    if (isUnique(error)) throw new CardError(`Work order ${reportedOrder} piece ${reportedPiece} already exists.`);
    throw error;
  }
}

async function moveCardInTx(tx: Tx, id: string, listName: string, actor: Actor, detail?: string) {
  const current = await tx.all<{ list_id: string; list_name: string }>(
    "select cards.list_id, lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.id = ?",
    [id],
  );
  if (!current[0]) throw new CardError("Card not found.", 404);
  const list = await resolveList(tx, listName);
  if (list.id === current[0].list_id) return { from: list.name, to: list.name, changed: false };
  const position = await tx.all<{ position: number }>("select coalesce(max(position), -1000) as position from cards where list_id = ?", [list.id]);
  await tx.run("update cards set list_id = ?, position = ?, updated_at = ? where id = ?", [
    list.id, Number(position[0]?.position ?? 0) + 1000, new Date().toISOString(), id,
  ]);
  const summary = detail
    ? `${actor.name} moved this from ${current[0].list_name} to ${list.name}. ${detail}`
    : `${actor.name} moved this from ${current[0].list_name} to ${list.name}.`;
  await activity(tx, id, actor, "moved", summary);
  await recordLifesaverListChange(tx, { cardId: id, fromList: current[0].list_name, toList: list.name });
  await recordListChangeForCounter(tx, { cardId: id, fromList: current[0].list_name, toList: list.name });
  return { from: current[0].list_name, to: list.name, changed: true };
}

export async function moveCard(id: string, listName: string, actor: Actor) {
  return transaction((tx) => moveCardInTx(tx, id, listName, actor));
}

export async function reconcileShopProgress(tx: Tx, cardId: string, actor: Actor) {
  const card = await tx.all<{ list_name: string; archived: number; origin: string | null }>(
    `select lists.name as list_name, cards.archived, cards.origin
     from cards join lists on lists.id = cards.list_id where cards.id = ?`,
    [cardId],
  );
  if (!card[0] || Number(card[0].archived) === 1 || card[0].origin === "trello") return;
  const lines = await tx.all<{
    kind: string;
    stock_status: string;
    item_code: string;
    vendor: string;
    description: string;
    metal_override: number | null;
  }>(
    "select kind, stock_status, item_code, vendor, description, metal_override from material_lines where card_id = ?",
    [cardId],
  );
  const target = shopMoveTarget(
    card[0].list_name,
    lines.map((line) => ({
      kind: line.kind,
      stockStatus: line.stock_status,
      itemCode: line.item_code,
      vendor: line.vendor,
      description: line.description,
      metalOverride: line.metal_override,
    })),
  );
  if (!target) return;
  await moveCardInTx(tx, cardId, target, actor, shopMoveNote(card[0].list_name, target));
}

export async function saveOrder(groups: { listId: string; cardIds: string[] }[], actor: Actor) {
  await transaction(async (tx) => {
    const planned: { cardId: string; listId: string; position: number; fromName: string | null; toName: string }[] = [];
    for (const group of groups) {
      const nextList = await tx.all<{ name: string }>("select name from lists where id = ?", [group.listId]);
      if (!nextList[0]) throw new CardError("That list does not exist.", 404);
      for (const [index, cardId] of group.cardIds.entries()) {
        const current = await tx.all<{ list_id: string; name: string }>(
          "select cards.list_id, lists.name from cards join lists on lists.id = cards.list_id where cards.id = ?",
          [cardId],
        );
        if (!current[0]) continue;
        planned.push({
          cardId,
          listId: group.listId,
          position: index * 1000,
          fromName: current[0].list_id === group.listId ? null : current[0].name,
          toName: nextList[0].name,
        });
      }
    }
    for (const item of planned) {
      await tx.run("update cards set list_id = ?, position = ?, updated_at = ? where id = ?", [
        item.listId, item.position, new Date().toISOString(), item.cardId,
      ]);
      if (item.fromName) {
        await activity(tx, item.cardId, actor, "moved", `${actor.name} moved this from ${item.fromName} to ${item.toName}.`);
        await recordLifesaverListChange(tx, { cardId: item.cardId, fromList: item.fromName, toList: item.toName });
        await recordListChangeForCounter(tx, { cardId: item.cardId, fromList: item.fromName, toList: item.toName });
      }
    }
  });
}

export async function setArchived(id: string, archived: boolean, actor: Actor) {
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [id]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    await tx.run("update cards set archived = ?, updated_at = ? where id = ?", [archived ? 1 : 0, new Date().toISOString(), id]);
    await activity(tx, id, actor, archived ? "archived" : "unarchived", archived ? `${actor.name} archived this card.` : `${actor.name} put this card back on the board.`);
  });
}

export async function writeLineStatus(tx: Tx, materialId: string, next: StockStatus, actor: Actor, summary: string) {
  const now = new Date().toISOString();
  const line = await tx.all<{ card_id: string; stock_status: string }>(
    "select card_id, stock_status from material_lines where id = ?",
    [materialId],
  );
  if (!line[0] || line[0].stock_status === next) return line[0]?.card_id;
  await tx.run(
    `update material_lines set
       prior_status = case when ? = 'ordered' and stock_status != 'ordered' then stock_status else null end,
       ordered_by = case when ? = 'ordered' then ? else ordered_by end,
       ordered_at = case when ? = 'ordered' then ? else ordered_at end,
       stock_status = ?
     where id = ?`,
    [next, next, actor.name, next, now, next, materialId],
  );
  await activity(tx, line[0].card_id, actor, "material_status", summary);
  return line[0].card_id;
}

export async function reconcileOrderPlacement(tx: Tx, cardId: string, actor: Actor) {
  const card = await tx.all<{ list_name: string; auto_order_placed: number; origin: string | null }>(
    `select lists.name as list_name, cards.auto_order_placed, cards.origin
     from cards join lists on lists.id = cards.list_id where cards.id = ?`,
    [cardId],
  );
  if (!card[0]) return;
  if (card[0].origin === "trello") return;
  const cardRow = await tx.all<{ work_order_number: string | null }>(
    "select work_order_number from cards where id = ?",
    [cardId],
  );
  const lines = await tx.all<{ kind: string; stock_status: string; item_code: string }>(
    "select kind, stock_status, item_code from material_lines where card_id = ?",
    [cardId],
  );
  const pulls = await tx.all<{ kind: string; item_key: string }>(
    "select kind, item_key from in_stock_pulls where card_id = ? and pulled = 1",
    [cardId],
  );
  const pulled = new Set(pulls.map((row) => `${parseKind(row.kind) ?? row.kind}\n${row.item_key}`));
  const workOrder = cardRow[0]?.work_order_number?.trim() ?? "";
  const manual = workOrder
    ? await tx.all<{ kind: string; stock_status: string }>(
        "select kind, stock_status from manual_order_lines where work_order_number = ?",
        [workOrder],
      )
    : [];
  const decision = placementDecision({
    listName: card[0].list_name,
    autoOrderPlaced: Number(card[0].auto_order_placed) === 1,
    lines: [
      ...lines.map((line) => ({
        kind: line.kind,
        stockStatus: line.stock_status,
        pulled: pulled.has(`${parseKind(line.kind) ?? line.kind}\n${pullItemKey(line.item_code)}`),
      })),
      ...manual.map((line) => ({ kind: line.kind, stockStatus: line.stock_status })),
    ],
  });
  if (decision === "stay") return;
  const targetName = decision === "place" ? ORDER_PLACED : NEW_WORK_ORDERS;
  const note = placementNote(decision);
  await moveCardInTx(tx, cardId, targetName, actor, note);
  await tx.run("update cards set auto_order_placed = ?, updated_at = ? where id = ?", [
    decision === "place" ? 1 : 0,
    new Date().toISOString(),
    cardId,
  ]);
  await tx.run(
    "insert into notes (id, card_id, author_name, author_user_id, body, created_at) values (?, ?, ?, ?, ?, ?)",
    [randomUUID(), cardId, actor.name, actor.userId, note, new Date().toISOString()],
  );
}

export async function reconcilePlacementForWorkOrder(workOrderNumber: string, actor: Actor) {
  const workOrder = workOrderNumber.trim();
  if (!workOrder) return;
  const cards = await all<{ id: string }>(
    `select cards.id from cards join lists on lists.id = cards.list_id
     where cards.work_order_number = ? and cards.archived = 0 and lists.kind = 'production'`,
    [workOrder],
  );
  for (const card of cards) {
    await transaction((tx) => reconcileOrderPlacement(tx, card.id, actor));
  }
}

export async function setMaterialStatus(materialId: string, status: string, actor: Actor) {
  const parsed = parseStatus(status);
  if (!parsed) throw new CardError("Unknown stock status.");
  const stems = await discontinuedStemSet();
  await transaction(async (tx) => {
    const line = await tx.all<{ card_id: string; item_code: string; kind: string; vendor: string; stock_status: string }>(
      "select card_id, item_code, kind, vendor, stock_status from material_lines where id = ?",
      [materialId],
    );
    if (!line[0]) throw new CardError("Material line not found.", 404);
    const next = coerceStatus(line[0].kind, line[0].item_code, parsed, stems);
    if (line[0].stock_status === next) return;
    const when = next === "ordered" ? ` at ${formatStamp(new Date().toISOString())}` : "";
    await writeLineStatus(
      tx,
      materialId,
      next,
      actor,
      `${actor.name} set ${line[0].item_code} (${kindLabel(line[0].kind)}${line[0].vendor ? `, ${line[0].vendor}` : ""}) to ${statusLabel(next)}${when}.`,
    );
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), line[0].card_id]);
    await reconcileOrderPlacement(tx, line[0].card_id, actor);
    await reconcileShopProgress(tx, line[0].card_id, actor);
  });
}

/** Mark a To Order line Order Placed, or restore the status it had before that click. */
export async function toggleMaterialOrdered(materialId: string, actor: Actor) {
  const stems = await discontinuedStemSet();
  await transaction(async (tx) => {
    const line = await tx.all<{
      card_id: string;
      item_code: string;
      kind: string;
      vendor: string;
      stock_status: string;
      prior_status: string | null;
    }>("select card_id, item_code, kind, vendor, stock_status, prior_status from material_lines where id = ?", [materialId]);
    if (!line[0]) throw new CardError("Material line not found.", 404);
    const current = line[0];
    if (current.stock_status === "ordered") {
      const restore = parseStatus(current.prior_status ?? "") ?? "not_in_stock";
      const next = coerceStatus(current.kind, current.item_code, restore, stems);
      await tx.run(
        "update material_lines set stock_status = ?, prior_status = null, ordered_by = null, ordered_at = null where id = ?",
        [next, materialId],
      );
      await activity(
        tx,
        current.card_id,
        actor,
        "material_status",
        `${actor.name} cleared Order Placed on ${current.item_code} (${kindLabel(current.kind)}) and restored ${statusLabel(next)}.`,
      );
    } else {
      const next = coerceStatus(current.kind, current.item_code, "ordered", stems);
      const when = formatStamp(new Date().toISOString());
      await writeLineStatus(
        tx,
        materialId,
        next,
        actor,
        `${actor.name} marked ${current.item_code} (${kindLabel(current.kind)}${current.vendor ? `, ${current.vendor}` : ""}) ${statusLabel(next)} at ${when}.`,
      );
    }
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), current.card_id]);
    await reconcileOrderPlacement(tx, current.card_id, actor);
    await reconcileShopProgress(tx, current.card_id, actor);
  });
}

function codesMatch(left: string, right: string): boolean {
  if (left.trim().toLowerCase() === right.trim().toLowerCase()) return true;
  const a = left.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const b = right.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!a || !b) return false;
  if (a === b) return true;
  const stem = (value: string) => (value.length > 1 && value.endsWith("D") ? value.slice(0, -1) : value);
  return stem(a) === stem(b);
}

export async function setMaterialLines(
  cardId: string,
  updates: { kind: string; itemCode?: string; stockStatus?: string; shopStatus?: string; description?: string }[],
  actor: Actor,
) {
  const stems = await discontinuedStemSet();
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    const pending: { id: string; itemCode: string; vendor: string; kind: string; status: string; label: string }[] = [];
    for (const update of updates) {
      const kind = parseKind(update.kind);
      if (!kind) throw new CardError(`Unknown material kind "${update.kind}".`);
      const chosen = update.stockStatus || update.shopStatus;
      if (!chosen) throw new CardError("Provide stockStatus or shopStatus.");
      const parsedStatus = parseStatus(chosen);
      if (!parsedStatus) throw new CardError(`Unknown stock status "${chosen}".`);
      const lines = await tx.all<{ id: string; stock_status: string; item_code: string; vendor: string }>(
        "select id, stock_status, item_code, vendor from material_lines where card_id = ? and kind = ?",
        [cardId, kind],
      );
      const matches = update.itemCode ? lines.filter((line) => codesMatch(line.item_code, update.itemCode ?? "")) : lines;
      if (!matches.length) {
        throw new CardError(
          update.itemCode
            ? `No ${kindLabel(kind)} line with item code ${update.itemCode} on this card.`
            : `No ${kindLabel(kind)} line on this card.`,
          404,
        );
      }
      if (!update.itemCode && matches.length > 1) {
        throw new CardError(`Provide itemCode. This card has more than one ${kindLabel(kind)} line.`);
      }
      for (const line of update.itemCode ? [matches[0]] : matches) {
        const lineStems = descriptionSaysDiscontinued(update.description)
          ? new Set([...stems, ...discontinuedStems([line.item_code])])
          : stems;
        const status = coerceStatus(kind, line.item_code, parsedStatus, lineStems);
        if (line.stock_status === status) continue;
        pending.push({
          id: line.id,
          itemCode: line.item_code,
          vendor: line.vendor,
          kind,
          status,
          label: statusLabel(status),
        });
      }
    }
    for (const line of pending) {
      const when = line.status === "ordered" ? ` at ${formatStamp(new Date().toISOString())}` : "";
      await writeLineStatus(
        tx,
        line.id,
        line.status as StockStatus,
        actor,
        `${actor.name} set ${line.itemCode} (${kindLabel(line.kind)}${line.vendor ? `, ${line.vendor}` : ""}) to ${line.label}${when}.`,
      );
    }
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), cardId]);
    if (pending.length) {
      await reconcileOrderPlacement(tx, cardId, actor);
      await reconcileShopProgress(tx, cardId, actor);
    }
  });
}

export async function addMaterial(cardId: string, input: { kind: string; itemCode: string; vendor?: string; stockStatus?: string }, actor: Actor) {
  const [line] = normalizeMaterials([input], false);
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    const position = await tx.all<{ position: number }>("select coalesce(max(position), -1) as position from material_lines where card_id = ?", [cardId]);
    await tx.run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status, description) values (?, ?, ?, ?, ?, ?, ?, ?)",
      [randomUUID(), cardId, Number(position[0]?.position ?? -1) + 1, line.kind, line.itemCode, line.vendor, line.stockStatus, line.description],
    );
    await activity(tx, cardId, actor, "material_status", `${actor.name} added ${line.itemCode} (${kindLabel(line.kind)}) as ${statusLabel(line.stockStatus)}.`);
    await reconcileShopProgress(tx, cardId, actor);
  });
}

export async function setMetalOverride(materialId: string, metal: boolean, actor: Actor) {
  await transaction(async (tx) => {
    const line = await tx.all<{ card_id: string; item_code: string; kind: string }>(
      "select card_id, item_code, kind from material_lines where id = ?",
      [materialId],
    );
    if (!line[0]) throw new CardError("Material line not found.", 404);
    if (!FRAME_KINDS.has(line[0].kind as MaterialKind)) throw new CardError("Only a frame line can be marked metal.");
    await tx.run("update material_lines set metal_override = ? where id = ?", [metal ? 1 : 0, materialId]);
    await activity(
      tx,
      line[0].card_id,
      actor,
      "updated",
      `${actor.name} marked ${line[0].item_code} as ${metal ? "a metal frame" : "not a metal frame"}.`,
    );
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), line[0].card_id]);
    await reconcileShopProgress(tx, line[0].card_id, actor);
  });
}

export async function updateMaterial(materialId: string, input: { itemCode: string; vendor: string; kind: string }, actor: Actor) {
  const kind = parseKind(input.kind);
  if (!kind) throw new CardError("Unknown material kind.");
  if (!input.itemCode.trim()) throw new CardError("Item code is required.");
  await transaction(async (tx) => {
    const line = await tx.all<{ card_id: string; item_code: string; vendor: string; kind: string }>(
      "select card_id, item_code, vendor, kind from material_lines where id = ?",
      [materialId],
    );
    if (!line[0]) throw new CardError("Material line not found.", 404);
    await tx.run("update material_lines set item_code = ?, vendor = ?, kind = ? where id = ?", [input.itemCode.trim(), input.vendor.trim(), kind, materialId]);
    if (line[0].item_code !== input.itemCode.trim() || line[0].vendor !== input.vendor.trim() || line[0].kind !== kind) {
      await activity(tx, line[0].card_id, actor, "updated", `${actor.name} edited material ${input.itemCode.trim()} (${kindLabel(kind)}).`);
    }
  });
}

export async function deleteMaterial(materialId: string, actor: Actor) {
  await transaction(async (tx) => {
    const line = await tx.all<{ card_id: string; item_code: string; kind: string }>("select card_id, item_code, kind from material_lines where id = ?", [materialId]);
    if (!line[0]) throw new CardError("Material line not found.", 404);
    await tx.run("delete from material_lines where id = ?", [materialId]);
    await activity(tx, line[0].card_id, actor, "updated", `${actor.name} removed ${line[0].item_code} (${kindLabel(line[0].kind)}).`);
    await reconcileShopProgress(tx, line[0].card_id, actor);
  });
}

export async function setField(cardId: string, fieldId: string, optionLabel: string, actor: Actor) {
  await transaction(async (tx) => {
    const field = await tx.all<{ name: string }>("select name from custom_fields where id = ?", [fieldId]);
    if (!field[0]) throw new CardError("Unknown custom field.", 404);
    const optionCount = await tx.all<{ n: number }>("select count(*) as n from custom_field_options where field_id = ?", [fieldId]);
    if (Number(optionCount[0]?.n ?? 0) === 0) {
      if (optionLabel && !/^\d+(\.\d+)?$/.test(optionLabel)) throw new CardError(`${field[0].name} must be a number.`);
    } else if (optionLabel) {
      const option = await tx.all<{ label: string }>("select label from custom_field_options where field_id = ? and label = ?", [fieldId, optionLabel]);
      if (!option[0]) throw new CardError(`"${optionLabel}" is not an option for ${field[0].name}.`);
    }
    await tx.run("delete from card_field_values where card_id = ? and field_id = ?", [cardId, fieldId]);
    if (optionLabel) await tx.run("insert into card_field_values (card_id, field_id, option_label) values (?, ?, ?)", [cardId, fieldId, optionLabel]);
    await activity(tx, cardId, actor, "field_changed", optionLabel ? `${actor.name} set ${field[0].name} to ${optionLabel}.` : `${actor.name} cleared ${field[0].name}.`);
  });
}

export async function toggleLabel(cardId: string, labelId: string, actor: Actor) {
  await transaction(async (tx) => {
    const label = await tx.all<{ name: string }>("select name from labels where id = ?", [labelId]);
    if (!label[0]) throw new CardError("Unknown label.", 404);
    const existing = await tx.all<{ label_id: string }>("select label_id from card_labels where card_id = ? and label_id = ?", [cardId, labelId]);
    if (existing[0]) {
      await tx.run("delete from card_labels where card_id = ? and label_id = ?", [cardId, labelId]);
      await activity(tx, cardId, actor, "label_changed", `${actor.name} removed the ${label[0].name} label.`);
    } else {
      await tx.run("insert into card_labels (card_id, label_id) values (?, ?)", [cardId, labelId]);
      await activity(tx, cardId, actor, "label_changed", `${actor.name} added the ${label[0].name} label.`);
    }
  });
}

export async function toggleAssignee(cardId: string, userId: string, actor: Actor) {
  await transaction(async (tx) => {
    const user = await tx.all<{ name: string }>("select name from users where id = ?", [userId]);
    if (!user[0]) throw new CardError("Unknown teammate.", 404);
    const existing = await tx.all<{ user_id: string }>("select user_id from card_assignees where card_id = ? and user_id = ?", [cardId, userId]);
    if (existing[0]) {
      await tx.run("delete from card_assignees where card_id = ? and user_id = ?", [cardId, userId]);
      await activity(tx, cardId, actor, "assignee_changed", `${actor.name} unassigned ${user[0].name}.`);
    } else {
      await tx.run("insert into card_assignees (card_id, user_id) values (?, ?)", [cardId, userId]);
      await activity(tx, cardId, actor, "assignee_changed", `${actor.name} assigned ${user[0].name}.`);
    }
  });
}

export async function toggleCheck(itemId: string, checked: boolean, actor: Actor) {
  await transaction(async (tx) => {
    const item = await tx.all<{ text: string; card_id: string }>(
      `select checklist_items.text, checklists.card_id from checklist_items
       join checklists on checklists.id = checklist_items.checklist_id where checklist_items.id = ?`,
      [itemId],
    );
    if (!item[0]) throw new CardError("Checklist item not found.", 404);
    await tx.run("update checklist_items set checked = ? where id = ?", [checked ? 1 : 0, itemId]);
    await activity(tx, item[0].card_id, actor, "checklist", checked ? `${actor.name} checked "${item[0].text}".` : `${actor.name} cleared "${item[0].text}".`);
  });
}

export async function addCheckItem(cardId: string, text: string, actor: Actor) {
  const body = text.trim();
  if (!body) throw new CardError("Checklist item is empty.");
  await transaction(async (tx) => {
    const checklist = await tx.all<{ id: string }>("select id from checklists where card_id = ? order by position limit 1", [cardId]);
    if (checklist[0]) {
      const position = await tx.all<{ position: number }>(
        "select coalesce(max(position), -1) as position from checklist_items where checklist_id = ?",
        [checklist[0].id],
      );
      await tx.run("insert into checklist_items (id, checklist_id, text, checked, position) values (?, ?, ?, 0, ?)", [
        randomUUID(), checklist[0].id, body, Number(position[0]?.position ?? -1) + 1,
      ]);
    } else {
      const checklistId = randomUUID();
      await tx.run("insert into checklists (id, card_id, title, position) values (?, ?, ?, 0)", [checklistId, cardId, "Checklist"]);
      await tx.run("insert into checklist_items (id, checklist_id, text, checked, position) values (?, ?, ?, 0, ?)", [
        randomUUID(), checklistId, body, 0,
      ]);
    }
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), cardId]);
    await activity(tx, cardId, actor, "checklist", `${actor.name} added checklist item "${body}".`);
  });
}

export async function saveWorkingNotes(cardId: string, body: string) {
  await transaction(async (tx) => {
    const card = await tx.all<{ working_notes: string }>("select working_notes from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    if (card[0].working_notes === body) return;
    await tx.run("update cards set working_notes = ?, updated_at = ? where id = ?", [body, new Date().toISOString(), cardId]);
  });
}

export async function addNote(cardId: string, body: string, actor: Actor) {
  const text = body.trim();
  if (!text) throw new CardError("Note is empty.");
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    const now = new Date().toISOString();
    await tx.run("insert into notes (id, card_id, author_name, author_user_id, body, created_at) values (?, ?, ?, ?, ?, ?)", [
      randomUUID(), cardId, actor.name, actor.userId, text, now,
    ]);
    await tx.run("update cards set updated_at = ? where id = ?", [now, cardId]);
    await activity(tx, cardId, actor, "note", `${actor.name} added a note.`);
  });
}

const ALLOWED_MIME = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"]);

function prepareAttachment(file: { filename: string; mimeType: string; bytes: Buffer }, pdfOnly: boolean) {
  if (file.bytes.length > 20 * 1024 * 1024) throw new CardError("Files must be 20 MB or smaller.");
  const filename = safeFilename(file.filename);
  if (isOrderPdf(filename, file.mimeType, file.bytes)) {
    return { filename: pdfFilename(filename), mimeType: "application/pdf", bytes: file.bytes };
  }
  if (pdfOnly) throw new CardError("Choose a PDF file (.pdf).");
  if (!ALLOWED_MIME.has(file.mimeType)) throw new CardError("Attach a PDF or an image.");
  return { filename, mimeType: file.mimeType, bytes: file.bytes };
}

export async function attachFile(
  cardId: string,
  file: { filename: string; mimeType: string; bytes: Buffer },
  actor: Actor,
  options?: { pdfOnly?: boolean },
) {
  const prepared = prepareAttachment(file, options?.pdfOnly === true);
  const filename = prepared.filename;
  const existing = await get<{ id: string; storage_key: string }>("select id, storage_key from attachments where card_id = ? and filename = ?", [cardId, filename]);
  const storageKey = existing?.storage_key ?? `${cardId}/${randomUUID()}-${filename}`;
  await saveUpload(storageKey, prepared.bytes, prepared.mimeType);
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    if (existing) {
      await tx.run("update attachments set mime_type = ?, byte_size = ?, created_at = ? where id = ?", [prepared.mimeType, prepared.bytes.length, new Date().toISOString(), existing.id]);
      await activity(tx, cardId, actor, "attachment", `${actor.name} replaced ${filename}.`);
    } else {
      const covers = await tx.all<{ id: string }>("select id from attachments where card_id = ? and is_cover = 1", [cardId]);
      const isCover = prepared.mimeType.startsWith("image/") && covers.length === 0 ? 1 : 0;
      await tx.run(
        "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
        [randomUUID(), cardId, filename, prepared.mimeType, prepared.bytes.length, storageKey, isCover, new Date().toISOString()],
      );
      await activity(tx, cardId, actor, "attachment", `${actor.name} attached ${filename}.`);
    }
  });
}

/**
 * Store the newest order PDF and drop older PDF rows on this card.
 * Image rows and their storage keys are left as they are.
 */
export async function replaceOrderPdf(
  cardId: string,
  file: { filename: string; mimeType: string; bytes: Buffer },
  actor: Actor,
) {
  const prepared = prepareAttachment(file, true);
  const card = await get<{ id: string }>("select id from cards where id = ?", [cardId]);
  if (!card) throw new CardError("Card not found.", 404);
  const existing = await all<{ id: string; filename: string; mime_type: string; storage_key: string }>(
    "select id, filename, mime_type, storage_key from attachments where card_id = ?",
    [cardId],
  );
  const doomed = previousOrderPdfs(existing.map((row) => ({
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    storageKey: row.storage_key,
  })));
  const photos = existing.filter((row) => !isStoredPdf({ filename: row.filename, mimeType: row.mime_type })).length;
  const storageKey = `${cardId}/${randomUUID()}-${prepared.filename}`;
  await saveUpload(storageKey, prepared.bytes, prepared.mimeType);
  await transaction(async (tx) => {
    const still = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!still[0]) throw new CardError("Card not found.", 404);
    for (const old of doomed) {
      await tx.run("delete from attachments where id = ?", [old.id]);
    }
    await tx.run(
      "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, 0, ?)",
      [randomUUID(), cardId, prepared.filename, prepared.mimeType, prepared.bytes.length, storageKey, new Date().toISOString()],
    );
    await tx.run("update cards set updated_at = ? where id = ?", [new Date().toISOString(), cardId]);
    const photoNote = photos === 1 ? "1 photo kept" : `${photos} photos kept`;
    await activity(tx, cardId, actor, "attachment", `${actor.name} replaced the order PDF (${photoNote}).`);
  });
  for (const old of doomed) {
    if (old.storageKey === storageKey) continue;
    await removeUpload(old.storageKey).catch((error) => {
      console.error(`Could not delete replaced order PDF ${old.storageKey}`, error);
    });
  }
}

export async function registerStoredFile(
  cardId: string,
  file: { filename: string; mimeType: string; byteSize: number; storageKey: string },
  actor: Actor,
  options?: { pdfOnly?: boolean },
) {
  if (!Number.isSafeInteger(file.byteSize) || file.byteSize <= 0) throw new CardError("File is empty.");
  if (file.byteSize > DIRECT_UPLOAD_MAX_BYTES) throw new CardError("Files must be 500 MB or smaller.");
  const described = describeAttachment(file);
  if (options?.pdfOnly && described.mimeType !== "application/pdf") throw new CardError("Choose a PDF file (.pdf).");
  const filename = described.filename;
  const storageKey = assertStorageKey(file.storageKey);
  const existing = await get<{ id: string; storage_key: string }>(
    "select id, storage_key from attachments where card_id = ? and filename = ?",
    [cardId, filename],
  );
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string }>("select id from cards where id = ?", [cardId]);
    if (!card[0]) throw new CardError("Card not found.", 404);
    if (existing) {
      await tx.run("update attachments set mime_type = ?, byte_size = ?, storage_key = ?, created_at = ? where id = ?", [
        described.mimeType,
        file.byteSize,
        storageKey,
        new Date().toISOString(),
        existing.id,
      ]);
      await activity(tx, cardId, actor, "attachment", `${actor.name} replaced ${filename}.`);
    } else {
      const covers = await tx.all<{ id: string }>("select id from attachments where card_id = ? and is_cover = 1", [cardId]);
      const isCover = described.mimeType.startsWith("image/") && covers.length === 0 ? 1 : 0;
      await tx.run(
        "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
        [randomUUID(), cardId, filename, described.mimeType, file.byteSize, storageKey, isCover, new Date().toISOString()],
      );
      await activity(tx, cardId, actor, "attachment", `${actor.name} attached ${filename}.`);
    }
  });
  if (existing && existing.storage_key !== storageKey) {
    await removeUpload(existing.storage_key).catch((error) => {
      console.error(`Could not delete attachment ${existing.storage_key}`, error);
    });
  }
}

export async function renameAttachment(attachmentId: string, filename: string, actor: Actor) {
  const next = safeFilename(filename);
  if (!next) throw new CardError("File name is empty.");
  await transaction(async (tx) => {
    const file = await tx.all<{ card_id: string; filename: string }>("select card_id, filename from attachments where id = ?", [attachmentId]);
    if (!file[0]) throw new CardError("Attachment not found.", 404);
    await tx.run("update attachments set filename = ? where id = ?", [next, attachmentId]);
    await activity(tx, file[0].card_id, actor, "attachment", `${actor.name} renamed ${file[0].filename} to ${next}.`);
  });
}

export async function setCover(attachmentId: string, actor: Actor) {
  await transaction(async (tx) => {
    const file = await tx.all<{ card_id: string; filename: string; mime_type: string }>(
      "select card_id, filename, mime_type from attachments where id = ?",
      [attachmentId],
    );
    if (!file[0]) throw new CardError("Attachment not found.", 404);
    if (!file[0].mime_type.startsWith("image/")) throw new CardError("Only a photo can be the cover.");
    await tx.run("update attachments set is_cover = 0 where card_id = ?", [file[0].card_id]);
    await tx.run("update attachments set is_cover = 1 where id = ?", [attachmentId]);
    await activity(tx, file[0].card_id, actor, "attachment", `${actor.name} set ${file[0].filename} as the cover.`);
  });
}

/**
 * Mark an In Stock mat or fillet Pulled, or revert it to Unpulled.
 * Leaves stock_status alone so intake and the daily stock check keep working.
 */
export async function toggleInStockPull(materialId: string, actor: Actor) {
  await transaction(async (tx) => {
    const line = await tx.all<{
      card_id: string;
      kind: string;
      item_code: string;
      stock_status: string;
      archived: number;
      list_kind: string;
    }>(
      `select material_lines.card_id, material_lines.kind, material_lines.item_code, material_lines.stock_status,
              cards.archived, lists.kind as list_kind
       from material_lines
       join cards on cards.id = material_lines.card_id
       join lists on lists.id = cards.list_id
       where material_lines.id = ?`,
      [materialId],
    );
    if (!line[0]) throw new CardError("Material line not found.", 404);
    const current = line[0];
    const kind = parseKind(current.kind) ?? current.kind;
    if (!isPullableKind(kind)) throw new CardError("Only mats and fillets can be marked pulled.");
    if (current.stock_status !== "in_stock") throw new CardError("Only an In Stock mat or fillet can be marked pulled.");
    if (Number(current.archived) === 1 || current.list_kind !== "production") {
      throw new CardError("That order is not active.");
    }
    const itemKey = pullItemKey(current.item_code);
    if (!itemKey) throw new CardError("That material has no item code.");
    const existing = await tx.all<{ pulled: number }>(
      "select pulled from in_stock_pulls where card_id = ? and kind = ? and item_key = ?",
      [current.card_id, kind, itemKey],
    );
    const nextPulled = !(existing[0] && Number(existing[0].pulled) === 1);
    const now = new Date().toISOString();
    await tx.run(
      `insert into in_stock_pulls (card_id, kind, item_key, pulled, pulled_by, pulled_at)
       values (?, ?, ?, ?, ?, ?)
       on conflict(card_id, kind, item_key) do update set
         pulled = excluded.pulled,
         pulled_by = excluded.pulled_by,
         pulled_at = excluded.pulled_at`,
      [current.card_id, kind, itemKey, nextPulled ? 1 : 0, nextPulled ? actor.name : null, nextPulled ? now : null],
    );
    await tx.run("update cards set updated_at = ? where id = ?", [now, current.card_id]);
    await tx.run(
      `insert into meta (key, value) values (?, ?)
       on conflict(key) do update set value = excluded.value`,
      ["board_revision", randomUUID()],
    );
    await activity(
      tx,
      current.card_id,
      actor,
      "material_pull",
      nextPulled
        ? `${actor.name} marked ${current.item_code} (${kindLabel(kind)}) pulled from stored stock.`
        : `${actor.name} marked ${current.item_code} (${kindLabel(kind)}) unpulled.`,
    );
    await reconcileOrderPlacement(tx, current.card_id, actor);
  });
}

export async function deleteAttachment(attachmentId: string, actor: Actor) {
  const file = await get<{ id: string; card_id: string; filename: string; storage_key: string }>(
    "select id, card_id, filename, storage_key from attachments where id = ?",
    [attachmentId],
  );
  if (!file) throw new CardError("Attachment not found.", 404);
  await run("delete from attachments where id = ?", [attachmentId]);
  await removeUpload(file.storage_key);
  await transaction(async (tx) => {
    await activity(tx, file.card_id, actor, "attachment", `${actor.name} removed ${file.filename}.`);
  });
}
