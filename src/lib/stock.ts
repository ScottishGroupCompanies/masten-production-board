import {
  MAT_ORDER_SIZES,
  isPhysicalHere,
  statusBucket,
  statusRank,
  type MaterialKind,
  type StockStatus,
} from "@/data/board-schema";

/** Frames, including stacked frames. They default to To Order until someone marks them In Stock. */
export const FRAME_KINDS = new Set<MaterialKind>([
  "frame",
  "inner_stacked_frame",
  "second_stacked_frame",
  "third_stacked_frame",
]);

/** Mats whose stock comes from the mats-in-stock sheet. */
export const MAT_KINDS = new Set<MaterialKind>(["top_mat", "second_mat", "third_mat"]);

/**
 * Glass and foam are bought in standard packs, not per work order.
 * `glazing` is glass. `backing` is foam (the intake also accepts kind "foam").
 */
export const PACK_KINDS = new Set<MaterialKind>(["glazing", "backing"]);

export function defaultStatusFor(kind: string): StockStatus {
  if (FRAME_KINDS.has(kind as MaterialKind)) return "not_in_stock";
  if (PACK_KINDS.has(kind as MaterialKind)) return "in_stock";
  return "needs_human_check";
}

export function isOrderableKind(kind: string): boolean {
  return !PACK_KINDS.has(kind as MaterialKind);
}

/** Letters and digits only, uppercased. Hyphens and spaces do not affect a match. */
export function codeKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Every stored discontinued code matches with or without a trailing D.
 * "C9893D" and "C-9893" are the same mat.
 */
export function discontinuedStems(codes: string[]): Set<string> {
  const stems = new Set<string>();
  for (const code of codes) {
    const key = codeKey(code);
    if (!key) continue;
    stems.add(key);
    if (key.length > 1 && key.endsWith("D")) stems.add(key.slice(0, -1));
    else stems.add(`${key}D`);
  }
  return stems;
}

export function matchesDiscontinued(itemCode: string, stems: Set<string>): boolean {
  const key = codeKey(itemCode);
  return Boolean(key) && stems.has(key);
}

export function descriptionSaysDiscontinued(description: string | undefined): boolean {
  return Boolean(description && /discontinued/i.test(description));
}

const ORDERING_BUCKETS = new Set(["to_order", "on_order"]);

/** Discontinued mats can only come from stock already on hand. They never become To Order or Order Placed. */
export function coerceStatus(kind: string, itemCode: string, status: StockStatus, stems: Set<string>): StockStatus {
  const bucket = statusBucket(status);
  if (PACK_KINDS.has(kind as MaterialKind) && bucket && ORDERING_BUCKETS.has(bucket)) return "in_stock";
  if (MAT_KINDS.has(kind as MaterialKind) && matchesDiscontinued(itemCode, stems)) {
    if (status === "in_stock" || isPhysicalHere(status)) return status;
    return "discontinued_attention";
  }
  return status;
}

/**
 * Next status for one mat or fillet during a sheet re-check.
 * Returns null when the line should stay as it is.
 *
 * A code on the sheet becomes In Stock, including a line that was Order Placed.
 * A more specific in-shop status (Here, Here & Joined, and the rest) is left as it is.
 * A code missing from the sheet becomes To Order when the line is only In Stock or Pending.
 * Order Placed, Here, and the shop's own steps stay put. Discontinued mats that are not
 * physically here become Discontinued – not in stock, needs attention.
 */
export function statusFromSheet(args: {
  kind: string;
  itemCode: string;
  current: StockStatus;
  inStock: Set<string>;
  stems: Set<string>;
}): StockStatus | null {
  if (PACK_KINDS.has(args.kind as MaterialKind) || FRAME_KINDS.has(args.kind as MaterialKind)) return null;
  const onSheet = matchesDiscontinued(args.itemCode, args.inStock);
  const discontinued = MAT_KINDS.has(args.kind as MaterialKind) && matchesDiscontinued(args.itemCode, args.stems);
  if (onSheet) {
    if (args.current === "in_stock" || isPhysicalHere(args.current)) return null;
    return "in_stock";
  }
  if (discontinued) {
    return args.current === "discontinued_attention" || isPhysicalHere(args.current) ? null : "discontinued_attention";
  }
  if (!MAT_KINDS.has(args.kind as MaterialKind) && args.kind !== "fillet") return null;
  if (args.current === "in_stock" || args.current === "needs_human_check") return "not_in_stock";
  return null;
}

/** A whole number, a fraction, or a mixed number such as 21 3/8. The fraction alternative comes first so "21 3/8" is not read as "8". */
const SIDE = String.raw`(?:(\d+)\s+(\d+)\s*/\s*(\d+)|(\d+)\s*/\s*(\d+)|(\d+(?:\.\d+)?))`;
const SIZE = new RegExp(`${SIDE}\\s*[x×]\\s*${SIDE}`, "i");

function readSide(match: RegExpMatchArray, offset: number): { value: number; text: string } | null {
  const whole = match[offset];
  const mixedNumer = match[offset + 1];
  const mixedDenom = match[offset + 2];
  const fracNumer = match[offset + 3];
  const fracDenom = match[offset + 4];
  const plain = match[offset + 5];
  if (whole && mixedNumer && mixedDenom) {
    const denominator = Number(mixedDenom);
    if (!denominator) return null;
    return {
      value: Number(whole) + Number(mixedNumer) / denominator,
      text: `${Number(whole)} ${Number(mixedNumer)}/${denominator}`,
    };
  }
  if (fracNumer && fracDenom) {
    const denominator = Number(fracDenom);
    if (!denominator) return null;
    return { value: Number(fracNumer) / denominator, text: `${Number(fracNumer)}/${denominator}` };
  }
  if (!plain) return null;
  const value = Number(plain);
  if (!Number.isFinite(value)) return null;
  return { value, text: Number.isInteger(value) ? String(value) : plain };
}

export function parseDimensions(size: string): { width: number; height: number } | null {
  const match = size.match(SIZE);
  if (!match) return null;
  const width = readSide(match, 1);
  const height = readSide(match, 7);
  if (!width || !height || width.value <= 0 || height.value <= 0) return null;
  return { width: width.value, height: height.value };
}

export function compactSize(size: string): string {
  const match = size.match(SIZE);
  if (!match) return size.trim();
  const width = readSide(match, 1);
  const height = readSide(match, 7);
  if (!width || !height) return size.trim();
  return `${width.text}x${height.text}`;
}

/** Fill the dimensions field from an explicit size, a `dimensions` value, or the first size in the art description. */
export function resolveDimensions(input: {
  size?: string | null;
  dimensions?: string | null;
  artDescription?: string | null;
}): string {
  const explicit = (input.dimensions ?? input.size ?? "").trim();
  if (explicit) return compactSize(explicit);
  const described = input.artDescription?.match(SIZE);
  if (!described) return "";
  return compactSize(described[0]);
}

function fits(pieceWidth: number, pieceHeight: number, stockWidth: number, stockHeight: number): boolean {
  return (
    (pieceWidth <= stockWidth && pieceHeight <= stockHeight) ||
    (pieceWidth <= stockHeight && pieceHeight <= stockWidth)
  );
}

/**
 * Mat sheet size to purchase. Nothing smaller than 32x40 is ordered.
 * Add the next stock sheet to MAT_ORDER_SIZES when the shop starts buying it.
 */
export function matOrderSizeLabel(size: string): string {
  const parsed = parseDimensions(size);
  if (!parsed) return "check size";
  for (const stock of MAT_ORDER_SIZES) {
    if (fits(parsed.width, parsed.height, stock.width, stock.height)) return stock.label;
  }
  return "check size";
}

export function orderSizeFor(kind: string, size: string): string {
  if (MAT_KINDS.has(kind as MaterialKind)) return matOrderSizeLabel(size);
  return size;
}

export function urgentLine<T extends { kind: string; stockStatus: StockStatus }>(lines: T[], kind: string): T | null {
  const matches = lines.filter((line) => line.kind === kind);
  if (!matches.length) return null;
  return [...matches].sort((a, b) => statusRank(a.stockStatus) - statusRank(b.stockStatus))[0];
}

/**
 * One row per kind and item code, in shop kind order.
 * Two different frames stay two rows. The same code keeps the more urgent status.
 * Kind is whatever is stored. This does not relabel a frame as a fillet.
 */
export function frontMaterialLines<T extends { kind: string; itemCode: string; stockStatus: StockStatus; position?: number }>(lines: T[]): T[] {
  const kindIndex = new Map<string, number>([
    ["frame", 0],
    ["inner_stacked_frame", 1],
    ["second_stacked_frame", 2],
    ["third_stacked_frame", 3],
    ["top_mat", 4],
    ["second_mat", 5],
    ["third_mat", 6],
    ["fillet", 7],
    ["glazing", 8],
    ["backing", 9],
    ["stretcher", 10],
    ["fabric", 11],
    ["engraving", 12],
  ]);
  const ordered = [...lines].sort((a, b) => {
    const ai = kindIndex.get(a.kind) ?? 50;
    const bi = kindIndex.get(b.kind) ?? 50;
    if (ai !== bi) return ai - bi;
    return (a.position ?? 0) - (b.position ?? 0);
  });
  const result: T[] = [];
  const indexByKey = new Map<string, number>();
  for (const line of ordered) {
    const code = line.itemCode.trim();
    if (!code) continue;
    const key = `${line.kind}\n${codeKey(code)}`;
    const existing = indexByKey.get(key);
    if (existing === undefined) {
      indexByKey.set(key, result.length);
      result.push(line);
      continue;
    }
    if (statusRank(line.stockStatus) < statusRank(result[existing].stockStatus)) result[existing] = line;
  }
  return result;
}
