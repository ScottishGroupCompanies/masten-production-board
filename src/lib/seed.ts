import { createHash, randomUUID } from "crypto";
import { CUSTOM_FIELDS, LABELS, LISTS, slugId } from "@/data/board-schema";
import { canonicalizeOrderPlacedStatus, foldFilletsIntoMaterials, mergeShopStatuses, normalizePackMaterials, removeEmptyRetiredColumns, removeProductionChecklists, removeUnusedLists, renameRedoList, renameVerifiedOrdersList } from "./board-maintenance";
import { isTransientDatabaseError } from "./d1";
import { isRetiredEmptyColumn } from "./board-lists";
import { renumberSharedInvoices } from "./invoice-numbering";
import { displayNameFromEmail, serverAllowlist } from "./allowlist";
import { assertProductionConfig } from "./config";
import { get, migrate, run, transaction } from "./db";
import { RETIRED_PASSWORD_HASH } from "./users";

/**
 * Bump when `migrate()` or a one-time maintenance pass changes.
 * Lists, labels, custom fields, and the allowlist env vars are already part
 * of the ready token, so those changes re-run setup without a bump.
 * A cold start whose stored token matches reads that marker and then checks
 * for empty retired columns. The column check also runs on a warm process,
 * so a restored empty column is removed without waiting for a new marker.
 */
export const DATABASE_SETUP_VERSION = "8";
export const DATABASE_READY_META_KEY = "database_ready";

const READY_MARKER_SQL = "select value from meta where key = ?";

export function isMissingSchemaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table/i.test(message);
}

function catalogFingerprint(): string {
  const body = JSON.stringify({
    lists: LISTS.map((list) => [list.name, list.kind]),
    labels: LABELS.map((label) => [label.name, label.color]),
    fields: CUSTOM_FIELDS.map((field) => [field.name, field.type, field.options]),
  });
  return createHash("sha256").update(body).digest("hex").slice(0, 16);
}

/** Version, catalog, and allowlist. Email order does not change the token. */
export function databaseReadyToken(): string {
  const { full, view } = serverAllowlist();
  return [
    DATABASE_SETUP_VERSION,
    catalogFingerprint(),
    [...full].sort().join(","),
    [...view].sort().join(","),
  ].join("\n");
}

async function readReadyMarker(): Promise<string | null> {
  try {
    const row = await get<{ value: string }>(READY_MARKER_SQL, [DATABASE_READY_META_KEY]);
    return row?.value ?? null;
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

async function writeReadyMarker(token: string): Promise<void> {
  await run(
    `insert into meta (key, value) values (?, ?)
     on conflict(key) do update set value = excluded.value`,
    [DATABASE_READY_META_KEY, token],
  );
}

async function setupDatabase(): Promise<void> {
  await migrate();
  await renameRedoList();
  await renameVerifiedOrdersList();
  await seedCatalog();
  await removeEmptyRetiredColumns();
  await removeUnusedLists();
  await removeProductionChecklists();
  await mergeShopStatuses();
  await foldFilletsIntoMaterials();
  await canonicalizeOrderPlacedStatus();
  await normalizePackMaterials();
  await renumberSharedInvoices();
  const { ensureCompletedCounterSetup } = await import("./completed-counter");
  await ensureCompletedCounterSetup();
}

export async function seedCatalog(): Promise<{ adminCreated: boolean }> {
  const retiredInCatalog = LISTS.filter((list) => isRetiredEmptyColumn(list.name)).map((list) => list.name);
  if (retiredInCatalog.length) {
    throw new Error(`Retired columns are still in the board catalog: ${retiredInCatalog.join(", ")}`);
  }
  if (LISTS.length !== 16) throw new Error(`Expected 16 lists, found ${LISTS.length}`);
  if (LABELS.length !== 50) throw new Error(`Expected 50 labels, found ${LABELS.length}`);
  if (CUSTOM_FIELDS.length !== 15) throw new Error(`Expected 15 custom fields, found ${CUSTOM_FIELDS.length}`);

  const now = new Date().toISOString();
  let adminCreated = false;
  const { full, view } = serverAllowlist();

  await transaction(async (tx) => {

    const catalog = LISTS.filter((list) => !isRetiredEmptyColumn(list.name));
    for (const [index, list] of catalog.entries()) {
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

let generation = 0;
let applied: { token: string; promise: Promise<void> } | null = null;

export function resetDatabaseStartupForTests(): void {
  generation += 1;
  applied = null;
}

async function applyDatabase(token: string, generationAtStart: number): Promise<void> {
  if (process.env.NEXT_PHASE !== "phase-production-build") assertProductionConfig();
  if (generation !== generationAtStart) return;
  const stored = await readReadyMarker();
  if (stored === token) return;
  if (generation !== generationAtStart) return;
  await setupDatabase();
  if (generation !== generationAtStart) return;
  await writeReadyMarker(token);
}

async function sweepRestoredColumns(generationAtStart: number): Promise<void> {
  if (generation !== generationAtStart) return;
  try {
    await removeEmptyRetiredColumns({ logKept: false });
  } catch (error) {
    if (!isTransientDatabaseError(error)) throw error;
    console.error("Retired-column sweep did not finish. The next request will try again.");
  }
}

export function ensureDatabase(): Promise<void> {
  const token = databaseReadyToken();
  if (!applied || applied.token !== token) {
    const generationAtStart = ++generation;
    const promise = applyDatabase(token, generationAtStart).catch((error) => {
      if (applied?.promise === promise) applied = null;
      throw error;
    });
    applied = { token, promise };
  }
  const generationAtStart = generation;
  return applied.promise.then(() => sweepRestoredColumns(generationAtStart));
}
