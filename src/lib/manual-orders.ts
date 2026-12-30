import { randomUUID } from "crypto";
import { parseKind, parseStatus, type MaterialKind } from "@/data/board-schema";
import { CardError, type Actor } from "./board-types";
import { all, get, run } from "./db";
import { MANUAL_ORDER_KINDS, type ManualOrderKind } from "./manual-orders-model";
import { isOrderableKind, matchesDiscontinued } from "./stock";
import { discontinuedStemSet } from "./discontinued";

export { MANUAL_ORDER_KINDS, type ManualOrderKind };

export type ManualOrderWrite = {
  kind: string;
  itemCode: string;
  vendor?: string;
  sizeText?: string;
  quantity?: string;
  workOrderNumber?: string;
  customerName?: string;
  note?: string;
};

export type ManualOrderRow = {
  id: string;
  kind: string;
  item_code: string;
  vendor: string;
  size_text: string;
  quantity: string;
  work_order_number: string;
  customer_name: string;
  note: string;
  stock_status: string;
  ordered_by: string | null;
  ordered_at: string | null;
};

const KIND_IDS = new Set<string>(MANUAL_ORDER_KINDS.map((item) => item.id));

export function parseManualOrderKind(value: string): ManualOrderKind | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "mat" || trimmed === "mats") return "top_mat";
  const parsed = parseKind(value) ?? trimmed;
  return KIND_IDS.has(parsed) ? (parsed as ManualOrderKind) : null;
}

export function normalizeManualOrder(input: ManualOrderWrite): {
  kind: MaterialKind;
  itemCode: string;
  vendor: string;
  sizeText: string;
  quantity: string;
  workOrderNumber: string;
  customerName: string;
  note: string;
} {
  const kind = parseManualOrderKind(input.kind);
  if (!kind) throw new CardError("Choose frame, mat, fillet, or other.");
  if (!isOrderableKind(kind)) throw new CardError("Glass and foam stay off the To Order list.");
  const itemCode = input.itemCode.trim();
  if (!itemCode) throw new CardError("Enter a material code.");
  return {
    kind,
    itemCode,
    vendor: input.vendor?.trim() ?? "",
    sizeText: input.sizeText?.trim() ?? "",
    quantity: input.quantity?.trim() ?? "",
    workOrderNumber: input.workOrderNumber?.trim() ?? "",
    customerName: input.customerName?.trim() ?? "",
    note: input.note?.trim() ?? "",
  };
}

export async function createManualOrderLine(input: ManualOrderWrite, actor: Actor): Promise<string> {
  const row = normalizeManualOrder(input);
  const stems = await discontinuedStemSet();
  if (matchesDiscontinued(row.itemCode, stems)) {
    throw new CardError("That mat is discontinued and stays off the To Order list.");
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  await run(
    `insert into manual_order_lines (
       id, kind, item_code, vendor, size_text, quantity, work_order_number, customer_name, note,
       stock_status, created_by, created_by_user_id, created_at, updated_at
     ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_in_stock', ?, ?, ?, ?)`,
    [
      id,
      row.kind,
      row.itemCode,
      row.vendor,
      row.sizeText,
      row.quantity,
      row.workOrderNumber,
      row.customerName,
      row.note,
      actor.name,
      actor.userId,
      now,
      now,
    ],
  );
  if (row.workOrderNumber) {
    const { reconcilePlacementForWorkOrder } = await import("./writes");
    await reconcilePlacementForWorkOrder(row.workOrderNumber, actor);
  }
  return id;
}

export async function listManualOrderLines(): Promise<ManualOrderRow[]> {
  return all<ManualOrderRow>(
    `select id, kind, item_code, vendor, size_text, quantity, work_order_number, customer_name, note,
            stock_status, ordered_by, ordered_at
     from manual_order_lines
     where stock_status in ('not_in_stock', 'ordered')
     order by vendor, created_at`,
  );
}

export async function toggleManualOrderLine(id: string, actor: Actor): Promise<void> {
  const line = await get<ManualOrderRow & { prior_status: string | null }>(
    "select id, kind, item_code, vendor, size_text, quantity, work_order_number, customer_name, note, stock_status, prior_status, ordered_by, ordered_at from manual_order_lines where id = ?",
    [id],
  );
  if (!line) throw new CardError("Manual order line not found.", 404);
  const now = new Date().toISOString();
  if (line.stock_status === "ordered") {
    await run(
      "update manual_order_lines set stock_status = ?, prior_status = null, ordered_by = null, ordered_at = null, updated_at = ? where id = ?",
      [line.prior_status || "not_in_stock", now, id],
    );
  } else {
    await run(
      "update manual_order_lines set stock_status = 'ordered', prior_status = ?, ordered_by = ?, ordered_at = ?, updated_at = ? where id = ?",
      [line.stock_status, actor.name, now, now, id],
    );
  }
  if (line.work_order_number.trim()) {
    const { reconcilePlacementForWorkOrder } = await import("./writes");
    await reconcilePlacementForWorkOrder(line.work_order_number, actor);
  }
}

export async function listManualOrderHistory(): Promise<ManualOrderRow[]> {
  return all<ManualOrderRow>(
    `select id, kind, item_code, vendor, size_text, quantity, work_order_number, customer_name, note,
            stock_status, ordered_by, ordered_at
     from manual_order_lines
     where ordered_at is not null and ordered_at != ''
     order by ordered_at desc`,
  );
}

export async function setManualOrderStatus(id: string, status: string, actor: Actor): Promise<void> {
  const parsed = parseStatus(status);
  if (!parsed) throw new CardError("Unknown stock status.");
  const line = await get<ManualOrderRow>("select id, kind, item_code, vendor, size_text, quantity, work_order_number, customer_name, note, stock_status, ordered_by, ordered_at from manual_order_lines where id = ?", [id]);
  if (!line) throw new CardError("Manual order line not found.", 404);
  const now = new Date().toISOString();
  await run(
    "update manual_order_lines set stock_status = ?, ordered_by = coalesce(ordered_by, ?), ordered_at = coalesce(ordered_at, ?), updated_at = ? where id = ?",
    [parsed, actor.name, now, now, id],
  );
  if (line.work_order_number.trim()) {
    const { reconcilePlacementForWorkOrder } = await import("./writes");
    await reconcilePlacementForWorkOrder(line.work_order_number, actor);
  }
}

export async function removeManualOrderLine(id: string, actor?: Actor): Promise<void> {
  const line = await get<{ id: string; work_order_number: string }>("select id, work_order_number from manual_order_lines where id = ?", [id]);
  if (!line) throw new CardError("Manual order line not found.", 404);
  await run("delete from manual_order_lines where id = ?", [id]);
  if (actor && line.work_order_number.trim()) {
    const { reconcilePlacementForWorkOrder } = await import("./writes");
    await reconcilePlacementForWorkOrder(line.work_order_number, actor);
  }
}

export async function lookupWorkOrderCustomer(workOrderNumber: string): Promise<string | null> {
  const workOrder = workOrderNumber.trim();
  if (!workOrder) return null;
  const card = await get<{ customer_name: string }>(
    `select cards.customer_name
     from cards join lists on lists.id = cards.list_id
     where cards.work_order_number = ? and cards.archived = 0 and lists.kind = 'production'
     order by cards.piece_index
     limit 1`,
    [workOrder],
  );
  return card?.customer_name?.trim() || null;
}

export function manualOrderSize(sizeText: string, quantity: string): string {
  const parts = [sizeText.trim(), quantity.trim() ? `qty ${quantity.trim()}` : ""].filter(Boolean);
  return parts.join(" · ");
}
