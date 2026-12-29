import { materialCodeMatches } from "./board-search";
import { formatDimensionDisplay } from "./dimension-display";

export const INVENTORY_KINDS = ["mat", "fillet"] as const;
export type InventoryKind = (typeof INVENTORY_KINDS)[number];

export const INVENTORY_AVAILABILITIES = ["available", "discontinued"] as const;
export type InventoryAvailability = (typeof INVENTORY_AVAILABILITIES)[number];

export const INVENTORY_STATUSES = ["in_stock", "used"] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];

export type InventoryItem = {
  id: string;
  kind: InventoryKind;
  vendor: string;
  code: string;
  codeKey: string;
  description: string;
  availability: InventoryAvailability;
  width: string;
  height: string;
  sizeLabel: string;
  pieces: number | null;
  stickLengths: string;
  totalFootage: string;
  location: string;
  notes: string;
  status: InventoryStatus;
  usedFor: string;
  usedWorkOrder: string;
  usedInvoice: string;
  source: string;
  raw: unknown;
  createdBy: string;
  createdByUserId: string | null;
  updatedBy: string;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  shareNote?: string | null;
  sbMatNote?: string | null;
};

export type InventoryWrite = {
  kind: InventoryKind;
  vendor?: string;
  code: string;
  description?: string;
  availability?: string;
  width?: string;
  height?: string;
  sizeLabel?: string;
  size?: string;
  pieces?: number | string | null;
  stickLengths?: string;
  totalFootage?: string | number | null;
  location?: string;
  notes?: string;
  status?: string;
  usedFor?: string;
  usedWorkOrder?: string;
  usedInvoice?: string;
  workOrder?: string;
  invoice?: string;
  source?: string;
  raw?: unknown;
  id?: string;
};

export function parseInventoryKind(value: unknown): InventoryKind | null {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (text === "mat" || text === "mats" || text === "matboard") return "mat";
  if (text === "fillet" || text === "fillets") return "fillet";
  return null;
}

export function parseAvailability(value: unknown): InventoryAvailability {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!text) return "available";
  if (text === "available" || text === "av" || text === "yes" || text === "in stock" || text === "here") {
    return "available";
  }
  if (
    text === "discontinued" ||
    text === "disc" ||
    text === "disco" ||
    text.startsWith("disc") ||
    text.includes("discontinued")
  ) {
    return "discontinued";
  }
  return "available";
}

export function parseInventoryStatus(value: unknown): InventoryStatus {
  const text = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (text === "used" || text === "consumed") return "used";
  return "in_stock";
}

export function normalizeVendor(kind: InventoryKind, vendor: string): string {
  const text = vendor.trim();
  if (!text) return "";
  const key = text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (kind === "mat") {
    if (key.startsWith("crescent")) return "Crescent";
    if (key.startsWith("bainbridge")) return "Bainbridge";
    if (key.startsWith("artique")) return "Artique";
  }
  if (kind === "fillet") {
    if (key === "l" || key.startsWith("larson") || key === "llarson") return "Larson";
    if (key === "cdnv") return "CDNV";
    if (key === "dc") return "DC";
  }
  return text;
}

export function normalizeLocation(value: string): string {
  const text = value.trim().toUpperCase().replace(/\s+/g, "");
  const match = text.match(/^T?(\d{1,2})$/);
  if (match) {
    const n = Number(match[1]);
    if (n >= 1 && n <= 12) return `T${n}`;
  }
  return value.trim();
}

export function parseMatSize(label: string): { width: string; height: string; sizeLabel: string } {
  const sizeLabel = label.trim().replace(/\s+/g, " ");
  const match = sizeLabel.match(/^(.+?)\s*[xX×]\s*(.+)$/);
  if (!match) return { width: "", height: "", sizeLabel };
  return { width: match[1].trim(), height: match[2].trim(), sizeLabel };
}

export function formatUsedFor(input: { workOrder?: string; invoice?: string; note?: string }): string {
  const workOrder = (input.workOrder ?? "").trim();
  const invoice = (input.invoice ?? "").trim();
  const note = (input.note ?? "").trim();
  const parts: string[] = [];
  if (workOrder) parts.push(`W.O. ${workOrder}`);
  if (invoice) parts.push(`Inv ${invoice}`);
  const head = parts.length ? `Used for ${parts.join(" / ")}` : "";
  if (head && note) return `${head}. ${note}`;
  return head || note;
}

export function inventorySizeText(
  item: Pick<InventoryItem, "kind" | "sizeLabel" | "width" | "height" | "pieces" | "stickLengths" | "totalFootage">,
): string {
  if (item.kind === "mat") {
    if (item.sizeLabel) return formatDimensionDisplay(item.sizeLabel);
    if (item.width && item.height) return formatDimensionDisplay(`${item.width} x ${item.height}`);
    return formatDimensionDisplay(item.width || item.height || "");
  }
  const bits = [
    item.width ? `${item.width}"` : "",
    item.pieces != null ? `${item.pieces} pc` : "",
    item.stickLengths,
    item.totalFootage ? `${item.totalFootage} ft` : "",
  ].filter(Boolean);
  return bits.join(" · ");
}

export function inventoryHintText(items: InventoryItem[]): string | null {
  const live = items.filter((item) => item.status === "in_stock");
  if (!live.length) return null;
  const first = live[0];
  const size = inventorySizeText(first);
  const place = first.location;
  const detail = [place, size].filter(Boolean).join(" · ");
  if (live.length === 1) return detail || first.code;
  return detail ? `${live.length} pieces · ${detail}` : `${live.length} pieces`;
}

export function inventoryNoteLines(notes: string): string[] {
  return notes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function isReservationNoteLine(line: string): boolean {
  return line.trim().startsWith("For W.O.");
}

export function reservationNotePrefix(workOrder: string): string {
  return `For W.O. ${workOrder.trim()}`;
}

export function noteHasWorkOrder(notes: string, workOrder: string): boolean {
  const prefix = reservationNotePrefix(workOrder);
  if (!workOrder.trim()) return false;
  return inventoryNoteLines(notes).some((line) => line === prefix || line.startsWith(`${prefix},`) || line.startsWith(`${prefix} `));
}

export function formatReservationNote(input: {
  workOrder: string;
  invoice: string;
  customer: string;
  note?: string;
  addedOn?: string;
}): string {
  const workOrder = input.workOrder.trim();
  const invoice = input.invoice.trim();
  const customer = input.customer.trim();
  const extra = (input.note ?? "").trim();
  const addedOn = (input.addedOn ?? "").trim();
  const line = `For W.O. ${workOrder}, Inv ${invoice}, ${customer} (added ${addedOn} by automation)`;
  return extra ? `${line} ${extra}` : line;
}

export function appendInventoryNote(notes: string, line: string): string {
  const current = notes.replace(/\s+$/g, "");
  return current ? `${current}\n${line}` : line;
}

export function removeReservationNote(notes: string, workOrder: string): string {
  const prefix = reservationNotePrefix(workOrder);
  return notes
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      return !(trimmed === prefix || trimmed.startsWith(`${prefix},`) || trimmed.startsWith(`${prefix} `));
    })
    .join("\n");
}

export type ReservationNote = {
  workOrder: string;
  invoice: string;
  customer: string;
  line: string;
};

export type ReservedOrderLookup = {
  workOrder: string;
  invoice: string | null;
  customer: string | null;
  listName: string | null;
  listKind: string | null;
  archived: boolean;
  active: boolean;
  cardId: string | null;
};

export type ReservedPiece = {
  item: InventoryItem;
  note: ReservationNote;
  conflict: boolean;
};

export type ReservedGroup = {
  workOrder: string;
  invoice: string;
  customer: string;
  listName: string | null;
  active: boolean;
  staleHint: string | null;
  pieces: ReservedPiece[];
};

export function parseReservationNote(line: string): ReservationNote | null {
  const text = line.trim();
  if (!isReservationNoteLine(text)) return null;
  const match = text.match(/^For W\.O\.\s*([A-Za-z0-9-]+)\s*,\s*Inv\.?\s*([^,]+)\s*,\s*(.+)$/i);
  if (!match) {
    const workOrder = text.replace(/^For W\.O\.\s*/i, "").split(/[,\s]/)[0]?.trim() ?? "";
    if (!workOrder) return null;
    return { workOrder, invoice: "", customer: "", line: text };
  }
  const customer = match[3].replace(/\s+\(added\b.*$/i, "").trim();
  return {
    workOrder: match[1].trim(),
    invoice: match[2].trim(),
    customer,
    line: text,
  };
}

export function reservationNotesFor(item: InventoryItem): ReservationNote[] {
  if (item.status === "used") return [];
  const notes: ReservationNote[] = [];
  const seen = new Set<string>();
  for (const line of inventoryNoteLines(item.notes)) {
    const parsed = parseReservationNote(line);
    if (!parsed || seen.has(parsed.workOrder)) continue;
    seen.add(parsed.workOrder);
    notes.push(parsed);
  }
  return notes;
}

function workOrderSortValue(workOrder: string): number {
  const digits = workOrder.replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

export function groupReservedInventory(
  items: InventoryItem[],
  orders: ReservedOrderLookup[] = [],
  query = "",
): ReservedGroup[] {
  const orderByWo = new Map(orders.map((order) => [order.workOrder, order]));
  const groups = new Map<string, ReservedGroup>();
  for (const item of items) {
    const notes = reservationNotesFor(item);
    if (!notes.length) continue;
    const conflict = notes.length > 1;
    for (const note of notes) {
      const lookup = orderByWo.get(note.workOrder);
      const invoice = lookup?.invoice || note.invoice;
      const customer = lookup?.customer || note.customer;
      const active = Boolean(lookup?.active);
      const staleHint = !lookup?.cardId
        ? "Order no longer active · no card"
        : lookup.active
          ? null
          : lookup.archived
            ? "Order no longer active · archived"
            : `Order no longer active · ${lookup.listName || "done list"}`;
      const group = groups.get(note.workOrder) ?? {
        workOrder: note.workOrder,
        invoice,
        customer,
        listName: lookup?.listName ?? null,
        active,
        staleHint,
        pieces: [],
      };
      if (!group.invoice && invoice) group.invoice = invoice;
      if (!group.customer && customer) group.customer = customer;
      group.pieces.push({ item, note, conflict });
      groups.set(note.workOrder, group);
    }
  }
  const text = query.trim().toLowerCase();
  return [...groups.values()]
    .map((group) => ({
      ...group,
      pieces: group.pieces.filter((piece) => {
        if (!text) return true;
        return (
          group.workOrder.toLowerCase().includes(text) ||
          group.invoice.toLowerCase().includes(text) ||
          group.customer.toLowerCase().includes(text) ||
          piece.note.line.toLowerCase().includes(text) ||
          piece.item.code.toLowerCase().includes(text) ||
          piece.item.vendor.toLowerCase().includes(text) ||
          piece.item.sizeLabel.toLowerCase().includes(text) ||
          piece.item.location.toLowerCase().includes(text)
        );
      }),
    }))
    .filter((group) => group.pieces.length > 0)
    .sort((a, b) => workOrderSortValue(b.workOrder) - workOrderSortValue(a.workOrder) || b.workOrder.localeCompare(a.workOrder));
}

export function reservedPieceCount(groups: ReservedGroup[]): number {
  return groups.reduce((sum, group) => sum + group.pieces.length, 0);
}

export function inventoryItemMatches(item: InventoryItem, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  if (materialCodeMatches(item.code, query)) return true;
  return (
    item.vendor.toLowerCase().includes(text) ||
    item.description.toLowerCase().includes(text) ||
    item.sizeLabel.toLowerCase().includes(text) ||
    item.location.toLowerCase().includes(text) ||
    item.notes.toLowerCase().includes(text) ||
    item.usedFor.toLowerCase().includes(text) ||
    item.width.toLowerCase().includes(text) ||
    item.stickLengths.toLowerCase().includes(text)
  );
}
