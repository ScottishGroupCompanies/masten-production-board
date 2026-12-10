export type ParsedTrelloTitle = {
  customerName: string;
  workOrderNumber: string;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  phone: string;
};

const WORK_ORDER = /W\.?\s*O\.?\s*#?\s*(\d+)/i;
const INVOICE = /Inv(?:oice)?\.?\s*#?\s*(\d+)/i;
const PIECE = /\(\s*(\d+)\s*(?:\/|of)\s*(\d+)\s*\)/i;
const SIZE = /^(\d{1,3}(?:\.\d+)?\s*[x×]\s*\d{1,3}(?:\.\d+)?(?:\s*[x×]\s*\d{1,3}(?:\.\d+)?)?)/i;
const PHONE = /(\+?(?:\(\s*)?\d[\d\s().-]{6,}\d)/;

/**
 * Parse a Trello card title of the form
 * `Customer W.O.##### Inv.###### (n/m) size phone`.
 * Invoice, piece, size, and phone may be omitted. Returns null when there is no work order.
 */
export function parseTrelloTitle(title: string): ParsedTrelloTitle | null {
  const text = title.replace(/\s+/g, " ").trim();
  const workOrder = WORK_ORDER.exec(text);
  if (!workOrder) return null;
  const customerName = text.slice(0, workOrder.index).trim();
  if (!customerName) return null;
  const afterWorkOrder = text.slice(workOrder.index + workOrder[0].length);
  const invoice = INVOICE.exec(afterWorkOrder);
  const piece = PIECE.exec(afterWorkOrder);
  const tailStart = piece
    ? piece.index + piece[0].length
    : invoice
      ? invoice.index + invoice[0].length
      : 0;
  const tail = afterWorkOrder.slice(tailStart).trim();
  const sizeMatch = SIZE.exec(tail);
  const size = sizeMatch ? sizeMatch[1].replace(/\s+/g, "").replace(/×/gi, "x") : "";
  const phoneSource = sizeMatch ? tail.slice(sizeMatch.index + sizeMatch[0].length) : tail;
  const phoneMatch = phoneSource.match(PHONE);
  const pieceIndex = piece ? Number(piece[1]) : null;
  const pieceCount = piece ? Number(piece[2]) : null;
  return {
    customerName,
    workOrderNumber: workOrder[1],
    invoiceNumber: invoice?.[1] ?? null,
    pieceIndex: pieceIndex && pieceIndex > 0 ? pieceIndex : null,
    pieceCount: pieceCount && pieceCount > 0 ? pieceCount : null,
    size,
    phone: phoneMatch ? phoneMatch[1].trim() : "",
  };
}
