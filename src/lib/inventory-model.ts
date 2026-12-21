import { materialCodeMatches } from "./board-search";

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
    if (item.sizeLabel) return item.sizeLabel;
    if (item.width && item.height) return `${item.width} x ${item.height}`;
    return item.width || item.height || "";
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
