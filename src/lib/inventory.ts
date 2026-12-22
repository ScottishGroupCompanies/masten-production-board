import { randomUUID } from "crypto";
import { z } from "zod";
import type { Actor } from "./board-types";
import { CardError } from "./board-types";
import { discontinuedStemSet } from "./discontinued";
import { all, get, transaction, type Tx } from "./db";
import {
  formatUsedFor,
  inventoryHintText,
  normalizeLocation,
  normalizeVendor,
  parseAvailability,
  parseInventoryKind,
  parseInventoryStatus,
  parseMatSize,
  appendInventoryNote,
  formatReservationNote,
  noteHasWorkOrder,
  removeReservationNote,
  reservationNotesFor,
  type InventoryItem,
  type InventoryKind,
  type InventoryWrite,
  type ReservedOrderLookup,
} from "./inventory-model";
import { isActiveWorkOrder } from "./board-lists";
import { codeKey, matchesDiscontinued } from "./stock";

export {
  formatUsedFor,
  inventoryHintText,
  inventoryItemMatches,
  inventorySizeText,
  normalizeLocation,
  normalizeVendor,
  parseAvailability,
  parseInventoryKind,
  parseInventoryStatus,
  parseMatSize,
  inventoryNoteLines,
  isReservationNoteLine,
  noteHasWorkOrder,
  parseReservationNote,
  reservationNotesFor,
  groupReservedInventory,
  reservedPieceCount,
} from "./inventory-model";
export type {
  InventoryAvailability,
  InventoryItem,
  InventoryKind,
  InventoryStatus,
  InventoryWrite,
  ReservationNote,
  ReservedGroup,
  ReservedOrderLookup,
  ReservedPiece,
} from "./inventory-model";

export const AUTOMATION_ACTOR: Actor = { name: "automation", userId: null };

type InventoryRow = {
  id: string;
  kind: string;
  vendor: string;
  code: string;
  code_key: string;
  description: string;
  availability: string;
  width: string;
  height: string;
  size_label: string;
  pieces: number | null;
  stick_lengths: string;
  total_footage: string;
  location: string;
  notes: string;
  status: string;
  used_for: string;
  used_work_order: string;
  used_invoice: string;
  source: string;
  raw: string;
  created_by: string;
  created_by_user_id: string | null;
  updated_by: string;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT = `select id, kind, vendor, code, code_key, description, availability, width, height, size_label,
  pieces, stick_lengths, total_footage, location, notes, status, used_for, used_work_order, used_invoice,
  source, raw, created_by, created_by_user_id, updated_by, updated_by_user_id, created_at, updated_at
  from inventory_items`;

function asText(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function asPieces(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.round(n));
}

function rawJson(value: unknown): string {
  if (value == null || value === "") return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function parseRaw(value: string): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] != null && record[key] !== "") return record[key];
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/** Accept camelCase, snake_case, and the sheet column names from the two inventory spreadsheets. */
export function normalizeInventoryInput(input: unknown, fallbackKind?: InventoryKind): InventoryWrite {
  const record = asRecord(input);
  const kind = parseInventoryKind(pick(record, ["kind", "type"]) ?? fallbackKind);
  if (!kind) throw new CardError("Each inventory item needs kind mat or fillet.");
  const code = asText(
    pick(record, ["code", "sku", "itemCode", "item_code", "filletNumber", "fillet_number", "matNumber", "mat_number", "Fillet Number", "MAT #", "mat number"]),
  );
  if (!code) throw new CardError("Each inventory item needs a code.");
  const sizeLabel = asText(pick(record, ["sizeLabel", "size_label", "size"]));
  const width = asText(pick(record, ["width", "WIDTH"]));
  const height = asText(pick(record, ["height"]));
  return {
    id: asText(record.id) || undefined,
    kind,
    vendor: asText(pick(record, ["vendor", "Vendor"])),
    code,
    description: asText(pick(record, ["description", "Description/Color", "color"])),
    availability: asText(pick(record, ["availability", "AVAILABLE or DISCONTINUED", "available"])),
    width,
    height,
    sizeLabel,
    size: sizeLabel,
    pieces: (pick(record, ["pieces", "# OF PIECES", "pieceCount"]) as number | string | null | undefined) ?? null,
    stickLengths: asText(pick(record, ["stickLengths", "stick_lengths", "STICK LENGTH & QUANTITY"])),
    totalFootage: (pick(record, ["totalFootage", "total_footage", "TOTAL FOOTAGE"]) as string | number | null | undefined) ?? "",
    location: asText(pick(record, ["location", "LOCATION"])),
    notes: asText(pick(record, ["notes", "NOTES", "note"])),
    status: asText(pick(record, ["status"])),
    usedFor: asText(pick(record, ["usedFor", "used_for"])),
    usedWorkOrder: asText(pick(record, ["usedWorkOrder", "used_work_order", "workOrder", "work_order"])),
    usedInvoice: asText(pick(record, ["usedInvoice", "used_invoice", "invoice"])),
    source: asText(pick(record, ["source"])),
    raw: record.raw ?? record,
  };
}

function prepared(input: InventoryWrite, stems: Set<string>) {
  const kind = input.kind;
  const code = input.code.trim();
  const key = codeKey(code);
  if (!key) throw new CardError("Each inventory item needs a code.");
  let availability = parseAvailability(input.availability);
  if (kind === "mat" && matchesDiscontinued(code, stems)) availability = "discontinued";
  const sizeFromLabel = parseMatSize(input.sizeLabel || input.size || "");
  const width = (input.width ?? "").trim() || sizeFromLabel.width;
  const height = kind === "mat" ? (input.height ?? "").trim() || sizeFromLabel.height : "";
  const sizeLabel =
    kind === "mat"
      ? sizeFromLabel.sizeLabel || (width && height ? `${width} x ${height}` : width || height)
      : (input.sizeLabel || input.size || "").trim();
  if (kind === "mat" && !sizeLabel) throw new CardError(`Mat ${code} needs a leftover size.`);
  const notes = (input.notes ?? "").trim();
  let status = parseInventoryStatus(input.status);
  let usedFor = (input.usedFor ?? "").trim();
  const usedWorkOrder = (input.usedWorkOrder ?? input.workOrder ?? "").trim();
  const usedInvoice = (input.usedInvoice ?? input.invoice ?? "").trim();
  if (!usedFor && /used for/i.test(notes)) {
    usedFor = notes;
    status = "used";
  }
  if ((usedWorkOrder || usedInvoice) && status !== "used" && !input.status) status = "used";
  if (status === "used" && !usedFor) usedFor = formatUsedFor({ workOrder: usedWorkOrder, invoice: usedInvoice, note: notes });
  return {
    kind,
    vendor: normalizeVendor(kind, input.vendor ?? ""),
    code,
    codeKey: key,
    description: (input.description ?? "").trim(),
    availability,
    width,
    height,
    sizeLabel,
    pieces: kind === "fillet" ? asPieces(input.pieces) : null,
    stickLengths: kind === "fillet" ? (input.stickLengths ?? "").trim() : "",
    totalFootage: kind === "fillet" ? asText(input.totalFootage) : "",
    location: kind === "fillet" ? normalizeLocation(input.location ?? "") : (input.location ?? "").trim(),
    notes,
    status,
    usedFor: status === "used" ? usedFor : "",
    usedWorkOrder: status === "used" ? usedWorkOrder : "",
    usedInvoice: status === "used" ? usedInvoice : "",
    source: (input.source ?? "").trim(),
    raw: rawJson(input.raw),
  };
}

function fromRow(row: InventoryRow, stems: Set<string>): InventoryItem {
  const kind = parseInventoryKind(row.kind) ?? "mat";
  let availability = parseAvailability(row.availability);
  if (kind === "mat" && matchesDiscontinued(row.code, stems)) availability = "discontinued";
  return {
    id: row.id,
    kind,
    vendor: row.vendor,
    code: row.code,
    codeKey: row.code_key,
    description: row.description,
    availability,
    width: row.width,
    height: row.height,
    sizeLabel: row.size_label,
    pieces: row.pieces == null ? null : Number(row.pieces),
    stickLengths: row.stick_lengths,
    totalFootage: row.total_footage,
    location: row.location,
    notes: row.notes,
    status: parseInventoryStatus(row.status),
    usedFor: row.used_for,
    usedWorkOrder: row.used_work_order,
    usedInvoice: row.used_invoice,
    source: row.source,
    raw: parseRaw(row.raw),
    createdBy: row.created_by,
    createdByUserId: row.created_by_user_id,
    updatedBy: row.updated_by,
    updatedByUserId: row.updated_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function discontinuedStemsSafe(): Promise<Set<string>> {
  try {
    return await discontinuedStemSet();
  } catch {
    return new Set();
  }
}

export async function listInventory(filters: { kind?: string; status?: string; code?: string; reservedFor?: string } = {}): Promise<InventoryItem[]> {
  const kind = filters.kind ? parseInventoryKind(filters.kind) : null;
  if (filters.kind && !kind) throw new CardError("kind must be mat or fillet.");
  const status = filters.status ? parseInventoryStatus(filters.status) : null;
  if (filters.status) {
    const raw = filters.status.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (raw !== "in_stock" && raw !== "used" && raw !== "instock") {
      throw new CardError("status must be in_stock or used.");
    }
  }
  const clauses: string[] = [];
  const args: (string | number | null)[] = [];
  if (kind) {
    clauses.push("kind = ?");
    args.push(kind);
  }
  if (status && filters.status) {
    clauses.push("status = ?");
    args.push(status);
  }
  const code = filters.code ? codeKey(filters.code) : "";
  if (filters.code && !code) throw new CardError("code is empty.");
  if (code) {
    clauses.push("code_key = ?");
    args.push(code);
  }
  const where = clauses.length ? ` where ${clauses.join(" and ")}` : "";
  const rows = await all<InventoryRow>(`${SELECT}${where} order by kind, vendor, code, size_label, location, created_at`, args);
  const stems = await discontinuedStemsSafe();
  const items = rows.map((row) => fromRow(row, stems));
  const reservedFor = filters.reservedFor?.trim() ?? "";
  if (!reservedFor) return items;
  return items.filter((item) => noteHasWorkOrder(item.notes, reservedFor));
}

export async function lookupReservedOrders(items: InventoryItem[]): Promise<ReservedOrderLookup[]> {
  const workOrders = [...new Set(items.flatMap((item) => reservationNotesFor(item).map((note) => note.workOrder)))];
  if (!workOrders.length) return [];
  const rows = await all<{
    id: string;
    work_order_number: string | null;
    invoice_number: string | null;
    customer_name: string;
    archived: number;
    list_name: string;
    list_kind: string;
  }>(
    `select cards.id, cards.work_order_number, cards.invoice_number, cards.customer_name, cards.archived,
            lists.name as list_name, lists.kind as list_kind
     from cards
     join lists on lists.id = cards.list_id
     where cards.work_order_number is not null`,
  );
  const wanted = new Set(workOrders);
  const best = new Map<string, ReservedOrderLookup>();
  for (const row of rows) {
    const workOrder = (row.work_order_number ?? "").trim();
    if (!wanted.has(workOrder)) continue;
    const archived = Number(row.archived) === 1;
    const active = isActiveWorkOrder(row.list_kind, archived);
    const next: ReservedOrderLookup = {
      workOrder,
      invoice: row.invoice_number,
      customer: row.customer_name,
      listName: row.list_name,
      listKind: row.list_kind,
      archived,
      active,
      cardId: row.id,
    };
    const current = best.get(workOrder);
    if (!current || (!current.active && next.active)) best.set(workOrder, next);
  }
  return workOrders.map(
    (workOrder) =>
      best.get(workOrder) ?? {
        workOrder,
        invoice: null,
        customer: null,
        listName: null,
        listKind: null,
        archived: false,
        active: false,
        cardId: null,
      },
  );
}

export async function getInventoryItem(id: string): Promise<InventoryItem> {
  const row = await get<InventoryRow>(`${SELECT} where id = ?`, [id]);
  if (!row) throw new CardError("Inventory item not found.", 404);
  const stems = await discontinuedStemsSafe();
  return fromRow(row, stems);
}

async function insertItem(tx: Tx, id: string, values: ReturnType<typeof prepared>, actor: Actor, now: string) {
  await tx.run(
    `insert into inventory_items (
      id, kind, vendor, code, code_key, description, availability, width, height, size_label,
      pieces, stick_lengths, total_footage, location, notes, status, used_for, used_work_order, used_invoice,
      source, raw, created_by, created_by_user_id, updated_by, updated_by_user_id, created_at, updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      values.kind,
      values.vendor,
      values.code,
      values.codeKey,
      values.description,
      values.availability,
      values.width,
      values.height,
      values.sizeLabel,
      values.pieces,
      values.stickLengths,
      values.totalFootage,
      values.location,
      values.notes,
      values.status,
      values.usedFor,
      values.usedWorkOrder,
      values.usedInvoice,
      values.source,
      values.raw,
      actor.name,
      actor.userId,
      actor.name,
      actor.userId,
      now,
      now,
    ],
  );
}

export async function createInventoryItem(input: InventoryWrite, actor: Actor): Promise<InventoryItem> {
  const stems = await discontinuedStemsSafe();
  const values = prepared(input, stems);
  const id = input.id?.trim() || randomUUID();
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await insertItem(tx, id, values, actor, now);
  });
  return getInventoryItem(id);
}

export async function updateInventoryItem(id: string, input: Partial<InventoryWrite>, actor: Actor): Promise<InventoryItem> {
  const current = await getInventoryItem(id);
  const merged: InventoryWrite = {
    kind: input.kind ?? current.kind,
    vendor: input.vendor ?? current.vendor,
    code: input.code ?? current.code,
    description: input.description ?? current.description,
    availability: input.availability ?? current.availability,
    width: input.width ?? current.width,
    height: input.height ?? current.height,
    sizeLabel: input.sizeLabel ?? input.size ?? current.sizeLabel,
    pieces: input.pieces === undefined ? current.pieces : input.pieces,
    stickLengths: input.stickLengths ?? current.stickLengths,
    totalFootage: input.totalFootage === undefined ? current.totalFootage : input.totalFootage,
    location: input.location ?? current.location,
    notes: input.notes ?? current.notes,
    status: input.status ?? current.status,
    usedFor: input.usedFor ?? current.usedFor,
    usedWorkOrder: input.usedWorkOrder ?? current.usedWorkOrder,
    usedInvoice: input.usedInvoice ?? current.usedInvoice,
    source: input.source ?? current.source,
    raw: input.raw === undefined ? current.raw : input.raw,
  };
  const stems = await discontinuedStemsSafe();
  const values = prepared(merged, stems);
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run(
      `update inventory_items set
        kind = ?, vendor = ?, code = ?, code_key = ?, description = ?, availability = ?, width = ?, height = ?, size_label = ?,
        pieces = ?, stick_lengths = ?, total_footage = ?, location = ?, notes = ?, status = ?, used_for = ?, used_work_order = ?,
        used_invoice = ?, source = ?, raw = ?, updated_by = ?, updated_by_user_id = ?, updated_at = ?
       where id = ?`,
      [
        values.kind,
        values.vendor,
        values.code,
        values.codeKey,
        values.description,
        values.availability,
        values.width,
        values.height,
        values.sizeLabel,
        values.pieces,
        values.stickLengths,
        values.totalFootage,
        values.location,
        values.notes,
        values.status,
        values.usedFor,
        values.usedWorkOrder,
        values.usedInvoice,
        values.source,
        values.raw,
        actor.name,
        actor.userId,
        now,
        id,
      ],
    );
  });
  return getInventoryItem(id);
}

function shopMonthDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${month}/${day}`;
}

export async function addInventoryReservationNote(
  id: string,
  input: { workOrder?: string; invoice?: string; customer?: string; note?: string },
  actor: Actor,
): Promise<InventoryItem> {
  const workOrder = (input.workOrder ?? "").trim();
  const invoice = (input.invoice ?? "").trim();
  const customer = (input.customer ?? "").trim();
  if (!workOrder) throw new CardError("workOrder is required.");
  if (!invoice) throw new CardError("invoice is required.");
  if (!customer) throw new CardError("customer is required.");
  const current = await getInventoryItem(id);
  if (current.status === "used") throw new CardError("That inventory piece is already used.", 409);
  if (noteHasWorkOrder(current.notes, workOrder)) return current;
  const line = formatReservationNote({
    workOrder,
    invoice,
    customer,
    note: input.note,
    addedOn: shopMonthDay(),
  });
  const notes = appendInventoryNote(current.notes, line);
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run(
      `update inventory_items set notes = ?, updated_by = ?, updated_by_user_id = ?, updated_at = ? where id = ?`,
      [notes, actor.name, actor.userId, now, id],
    );
  });
  return getInventoryItem(id);
}

export async function removeInventoryReservationNote(id: string, workOrder: string, actor: Actor): Promise<InventoryItem> {
  const wo = workOrder.trim();
  if (!wo) throw new CardError("workOrder is required.");
  const current = await getInventoryItem(id);
  if (!noteHasWorkOrder(current.notes, wo)) return current;
  const notes = removeReservationNote(current.notes, wo);
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run(
      `update inventory_items set notes = ?, updated_by = ?, updated_by_user_id = ?, updated_at = ? where id = ?`,
      [notes, actor.name, actor.userId, now, id],
    );
  });
  return getInventoryItem(id);
}

export async function markInventoryUsed(
  id: string,
  input: { workOrder?: string; invoice?: string; note?: string },
  actor: Actor,
): Promise<InventoryItem> {
  const current = await getInventoryItem(id);
  const usedFor = formatUsedFor(input) || current.usedFor || "Used";
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run(
      `update inventory_items set status = 'used', used_for = ?, used_work_order = ?, used_invoice = ?,
        updated_by = ?, updated_by_user_id = ?, updated_at = ? where id = ?`,
      [usedFor, (input.workOrder ?? "").trim(), (input.invoice ?? "").trim(), actor.name, actor.userId, now, id],
    );
  });
  return getInventoryItem(id);
}

export async function restoreInventoryItem(id: string, actor: Actor): Promise<InventoryItem> {
  await getInventoryItem(id);
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    await tx.run(
      `update inventory_items set status = 'in_stock', used_for = '', used_work_order = '', used_invoice = '',
        updated_by = ?, updated_by_user_id = ?, updated_at = ? where id = ?`,
      [actor.name, actor.userId, now, id],
    );
  });
  return getInventoryItem(id);
}

export async function deleteInventoryItem(id: string): Promise<void> {
  await getInventoryItem(id);
  await transaction(async (tx) => {
    await tx.run("delete from inventory_items where id = ?", [id]);
  });
}

const importItemSchema = z.record(z.string(), z.unknown());

const importSchema = z.object({
  items: z.array(z.unknown()),
  replace: z.boolean().optional(),
});

export async function importInventory(body: unknown, actor: Actor = AUTOMATION_ACTOR) {
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) throw new CardError("Send { items: [...], replace?: boolean }.");
  const replace = parsed.data.replace === true;
  if (!parsed.data.items.length) throw new CardError("items must include at least one inventory row.");
  const writes = parsed.data.items.map((item, index) => {
    const check = importItemSchema.safeParse(item);
    if (!check.success) throw new CardError(`Item ${index + 1} must be an object.`);
    try {
      return normalizeInventoryInput(item);
    } catch (error) {
      if (error instanceof CardError) throw new CardError(`Item ${index + 1}: ${error.message}`);
      throw error;
    }
  });
  const kinds = [...new Set(writes.map((item) => item.kind))];
  const stems = await discontinuedStemsSafe();
  const preparedItems = writes.map((item, index) => {
    try {
      return { id: item.id?.trim() || randomUUID(), values: prepared(item, stems) };
    } catch (error) {
      if (error instanceof CardError) throw new CardError(`Item ${index + 1}: ${error.message}`);
      throw error;
    }
  });
  const now = new Date().toISOString();
  let deleted = 0;
  await transaction(async (tx) => {
    if (replace) {
      for (const kind of kinds) {
        const existing = await tx.all<{ n: number }>("select count(*) as n from inventory_items where kind = ?", [kind]);
        deleted += Number(existing[0]?.n ?? 0);
        await tx.run("delete from inventory_items where kind = ?", [kind]);
      }
    }
    for (const item of preparedItems) {
      await insertItem(tx, item.id, item.values, actor, now);
    }
  });
  const counts = {
    received: writes.length,
    inserted: preparedItems.length,
    deleted,
    replace,
    kinds,
    mats: preparedItems.filter((item) => item.values.kind === "mat").length,
    fillets: preparedItems.filter((item) => item.values.kind === "fillet").length,
  };
  return counts;
}

export async function inventoryHintsForCodes(codes: string[]): Promise<Map<string, string>> {
  const keys = [...new Set(codes.map((code) => codeKey(code)).filter(Boolean))];
  const hints = new Map<string, string>();
  if (!keys.length) return hints;
  const items = await listInventory({ status: "in_stock" });
  const byKey = new Map<string, InventoryItem[]>();
  for (const item of items) {
    const bucket = byKey.get(item.codeKey) ?? [];
    bucket.push(item);
    byKey.set(item.codeKey, bucket);
    if (item.kind === "mat" && item.codeKey.endsWith("D") && item.codeKey.length > 1) {
      const stem = item.codeKey.slice(0, -1);
      const stemBucket = byKey.get(stem) ?? [];
      stemBucket.push(item);
      byKey.set(stem, stemBucket);
    }
  }
  for (const key of keys) {
    const matches = byKey.get(key) ?? (key.endsWith("D") ? byKey.get(key.slice(0, -1)) : byKey.get(`${key}D`)) ?? [];
    const hint = inventoryHintText(matches);
    if (hint) hints.set(key, hint);
  }
  return hints;
}

export function publicInventoryItem(item: InventoryItem) {
  return {
    id: item.id,
    kind: item.kind,
    vendor: item.vendor,
    code: item.code,
    description: item.description,
    availability: item.availability,
    width: item.width,
    height: item.height,
    sizeLabel: item.sizeLabel,
    pieces: item.pieces,
    stickLengths: item.stickLengths,
    totalFootage: item.totalFootage,
    location: item.location,
    notes: item.notes,
    status: item.status,
    usedFor: item.usedFor,
    usedWorkOrder: item.usedWorkOrder,
    usedInvoice: item.usedInvoice,
    source: item.source,
    raw: item.raw,
    createdBy: item.createdBy,
    updatedBy: item.updatedBy,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
