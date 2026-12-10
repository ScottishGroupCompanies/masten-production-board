import { transaction, all, type Tx } from "./db";

export type InvoicePieceCard = {
  id: string;
  workOrderNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
};

export type InvoicePieceUpdate = {
  id: string;
  pieceIndex: number;
  pieceCount: number;
};

/** Ascending work-order number. Digits compare as numbers, so 999 comes before 1000. */
export function compareWorkOrders(a: string, b: string): number {
  const byNumber = a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
  if (byNumber !== 0) return byNumber;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Rank of each distinct work order, 1-based, in ascending work-order number. */
export function invoiceWorkOrderSlots(workOrders: string[]): Map<string, { index: number; count: number }> {
  const distinct = [...new Set(workOrders.map((order) => order.trim()).filter(Boolean))];
  distinct.sort(compareWorkOrders);
  const slots = new Map<string, { index: number; count: number }>();
  distinct.forEach((order, index) => slots.set(order, { index: index + 1, count: distinct.length }));
  return slots;
}

function asNumber(value: number | null): number | null {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * piece_count is the number of distinct work orders on the invoice.
 * piece_index is that work order's place in ascending order.
 * A work order with several cards keeps each card's piece_index so the
 * unique (work order, piece) key still holds. Safe to run again.
 */
export function planInvoiceNumbering(cards: InvoicePieceCard[]): InvoicePieceUpdate[] {
  const keyed = cards.flatMap((card) => {
    const workOrderNumber = card.workOrderNumber?.trim() || "";
    if (!workOrderNumber) return [];
    return [{
      id: card.id,
      workOrderNumber,
      pieceIndex: asNumber(card.pieceIndex),
      pieceCount: asNumber(card.pieceCount),
    }];
  });
  const slots = invoiceWorkOrderSlots(keyed.map((card) => card.workOrderNumber));
  const perOrder = new Map<string, number>();
  for (const card of keyed) perOrder.set(card.workOrderNumber, (perOrder.get(card.workOrderNumber) ?? 0) + 1);
  const updates: InvoicePieceUpdate[] = [];
  for (const card of keyed) {
    const slot = slots.get(card.workOrderNumber);
    if (!slot) continue;
    const multiple = (perOrder.get(card.workOrderNumber) ?? 0) > 1;
    if (multiple) {
      if (card.pieceIndex == null || card.pieceCount === slot.count) continue;
      updates.push({ id: card.id, pieceIndex: card.pieceIndex, pieceCount: slot.count });
      continue;
    }
    if (card.pieceIndex === slot.index && card.pieceCount === slot.count) continue;
    updates.push({ id: card.id, pieceIndex: slot.index, pieceCount: slot.count });
  }
  return updates;
}

/** Numbers shown on the card: work order N of M on this invoice. */
export function pieceForDisplay(
  card: { workOrderNumber: string | null; pieceIndex: number | null; pieceCount: number | null },
  invoiceWorkOrders: (string | null)[],
): { pieceIndex: number | null; pieceCount: number | null } {
  const order = card.workOrderNumber?.trim();
  if (!order) return { pieceIndex: card.pieceIndex, pieceCount: card.pieceCount };
  const slot = invoiceWorkOrderSlots(
    invoiceWorkOrders.flatMap((value) => {
      const trimmed = value?.trim();
      return trimmed ? [trimmed] : [];
    }),
  ).get(order);
  if (!slot) return { pieceIndex: card.pieceIndex, pieceCount: card.pieceCount };
  return { pieceIndex: slot.index, pieceCount: slot.count };
}

/**
 * A payload for one piece updates the only card on that work order, even when
 * its piece_index does not match. Several pieces still match piece by piece.
 */
export function matchWorkOrderPiece<T extends { piece_index: number | null }>(
  existing: T[],
  pieceIndex: number,
  incomingCount: number,
): T | undefined {
  const exact = existing.find((row) => Number(row.piece_index) === pieceIndex);
  if (exact) return exact;
  if (existing.length === 1 && incomingCount === 1) return existing[0];
  return undefined;
}

export async function applyInvoiceNumbering(tx: Tx, invoiceNumber: string | null | undefined): Promise<number> {
  const invoice = invoiceNumber?.trim();
  if (!invoice) return 0;
  const rows = await tx.all<{
    id: string;
    work_order_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
  }>(
    `select id, work_order_number, piece_index, piece_count from cards
     where invoice_number = ? and coalesce(origin, 'live') != 'trello'`,
    [invoice],
  );
  const updates = planInvoiceNumbering(rows.map((row) => ({
    id: row.id,
    workOrderNumber: row.work_order_number,
    pieceIndex: row.piece_index,
    pieceCount: row.piece_count,
  })));
  const now = new Date().toISOString();
  for (const update of updates) {
    await tx.run(
      "update cards set piece_index = ?, piece_count = ?, updated_at = ? where id = ?",
      [update.pieceIndex, update.pieceCount, now, update.id],
    );
  }
  return updates.length;
}

/** Rewrite stored invoice places once. A second run changes nothing. */
export async function renumberSharedInvoices(): Promise<number> {
  const rows = await all<{
    id: string;
    invoice_number: string;
    work_order_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
  }>(
    `select id, invoice_number, work_order_number, piece_index, piece_count
     from cards
     where invoice_number is not null and trim(invoice_number) != ''
       and coalesce(origin, 'live') != 'trello'`,
  );
  const byInvoice = new Map<string, InvoicePieceCard[]>();
  for (const row of rows) {
    const invoice = row.invoice_number.trim();
    const group = byInvoice.get(invoice) ?? [];
    group.push({
      id: row.id,
      workOrderNumber: row.work_order_number,
      pieceIndex: row.piece_index,
      pieceCount: row.piece_count,
    });
    byInvoice.set(invoice, group);
  }
  const updates = [...byInvoice.values()].flatMap((group) => planInvoiceNumbering(group));
  if (!updates.length) return 0;
  const now = new Date().toISOString();
  await transaction(async (tx) => {
    for (const update of updates) {
      await tx.run(
        "update cards set piece_index = ?, piece_count = ?, updated_at = ? where id = ?",
        [update.pieceIndex, update.pieceCount, now, update.id],
      );
    }
  });
  console.log(`Numbered work orders on shared invoices (${updates.length} cards).`);
  return updates.length;
}
