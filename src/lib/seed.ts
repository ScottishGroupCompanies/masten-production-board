import { randomUUID } from "crypto";
import { CUSTOM_FIELDS, LABELS, LISTS, slugId } from "@/data/board-schema";
import { canonicalizeOrderPlacedStatus, foldFilletsIntoMaterials, mergeShopStatuses, normalizePackMaterials, removeProductionChecklists, removeUnusedLists, renameRedoList, renameVerifiedOrdersList } from "./board-maintenance";
import { renumberSharedInvoices } from "./invoice-numbering";
import { displayNameFromEmail, serverAllowlist } from "./allowlist";
import { assertProductionConfig } from "./config";
import { ensureReady, migrate, transaction } from "./db";
import { RETIRED_PASSWORD_HASH } from "./users";

export async function seedCatalog(): Promise<{ adminCreated: boolean }> {
  if (LISTS.length !== 19) throw new Error(`Expected 19 lists, found ${LISTS.length}`);
  if (LABELS.length !== 50) throw new Error(`Expected 50 labels, found ${LABELS.length}`);
  if (CUSTOM_FIELDS.length !== 15) throw new Error(`Expected 15 custom fields, found ${CUSTOM_FIELDS.length}`);

  const now = new Date().toISOString();
  let adminCreated = false;
  const { full, view } = serverAllowlist();

  await transaction(async (tx) => {

    for (const [index, list] of LISTS.entries()) {
      await tx.run(
        `insert into lists (id, name, position, kind) values (?, ?, ?, ?)
         on conflict(name) do update set position = excluded.position, kind = excluded.kind`,
        [slugId("list", list.name), list.name, index, list.kind],
      );
    }
    for (const [index, label] of LABELS.entries()) {
      await tx.run(
        `insert into labels (id, name, color, position) values (?, ?, ?, ?)
         on conflict(name) do update set color = excluded.color, position = excluded.position`,
        [`${slugId("label", label.name)}-${index}`, label.name, label.color, index],
      );
    }
    for (const [index, field] of CUSTOM_FIELDS.entries()) {
      await tx.run(
        `insert into custom_fields (id, name, position) values (?, ?, ?)
         on conflict(name) do update set position = excluded.position`,
        [slugId("field", field.name), field.name, index],
      );
      for (const [optionIndex, option] of field.options.entries()) {
        const suffix = randomUUID().slice(0, 8);
        const optionKey = String(optionIndex);
        await tx.run(
          `update custom_field_options set position = ?
           where label = ? and field_id = (select id from custom_fields where name = ?)`,
          [optionIndex, option, field.name],
        );
        // Option ids stay `${stored field id}-${index}`. The index is bound as text so
        // SQLite does not turn 0 into 0.0. A short suffix is used only when that id is taken.
        await tx.run(
          `insert into custom_field_options (id, field_id, label, position)
           select
             case
               when exists (select 1 from custom_field_options where id = custom_fields.id || '-' || ?)
               then custom_fields.id || '-' || ? || '-' || ?
               else custom_fields.id || '-' || ?
             end,
             custom_fields.id,
             ?,
             ?
           from custom_fields
           where custom_fields.name = ?
             and not exists (
               select 1 from custom_field_options
               where field_id = custom_fields.id and label = ?
             )`,
          [optionKey, optionKey, suffix, optionKey, option, optionIndex, field.name, option],
        );
      }
    }

    for (const [email, role] of [...full.map((email) => [email, "admin"] as const), ...view.map((email) => [email, "marketing"] as const)]) {
      const existing = await tx.all<{ id: string }>("select id from users where email = ?", [email]);
      if (!existing[0]) {
        await tx.run(
          `insert into users (id, email, name, password_hash, role, created_at) values (?, ?, ?, ?, ?, ?)`,
          [randomUUID(), email, displayNameFromEmail(email), RETIRED_PASSWORD_HASH, role, now],
        );
        adminCreated = true;
      } else {
        await tx.run("update users set role = ? where email = ?", [role, email]);
      }
    }

    await tx.run(
      `insert into meta (key, value) values (?, ?)
       on conflict(key) do update set value = excluded.value`,
      ["schema_version", "1"],
    );
  });

  return { adminCreated };
}

export function ensureDatabase(): Promise<void> {
  return ensureReady(async () => {
    if (process.env.NEXT_PHASE !== "phase-production-build") assertProductionConfig();
    await migrate();
    await renameRedoList();
    await renameVerifiedOrdersList();
    await seedCatalog();
    await removeUnusedLists();
    await removeProductionChecklists();
    await mergeShopStatuses();
    await foldFilletsIntoMaterials();
    await canonicalizeOrderPlacedStatus();
    await normalizePackMaterials();
    await renumberSharedInvoices();
  });
}
