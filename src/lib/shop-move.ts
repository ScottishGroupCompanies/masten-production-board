import { statusBucket } from "@/data/board-schema";
import { FRAME_KINDS, MAT_KINDS, PACK_KINDS } from "./stock";
import { looksLikeMetalFrame } from "./metal-frame";
import type { MaterialKind } from "@/data/board-schema";

/** Stored list names, in board order. */
export const SHOP_LIST_ORDER = [
  "Verified Orders",
  "Order(s) Placed",
  "Special Orders",
  "Backorders",
  "Stalled",
  "Re-do's",
  "Chop and Join",
  "Matting",
  "Close",
  "Stretch",
  "XStitch/Special Mount/Repairs",
  "Completed 🎊",
  "Ready to be Archived",
] as const;

/**
 * Production columns after Verified Orders and before Completed.
 * Verified Orders keeps the existing Order Placed move. Completed and archive stay put.
 */
export const IN_PROGRESS_LISTS = [
  "Order(s) Placed",
  "Special Orders",
  "Backorders",
  "Stalled",
  "Re-do's",
  "Chop and Join",
  "Matting",
  "Close",
  "Stretch",
  "XStitch/Special Mount/Repairs",
] as const;

export const CHOP_AND_JOIN_LIST = "Chop and Join";
export const MATTING_LIST = "Matting";
export const CLOSE_LIST = "Close";

const CHOP_STATUSES = new Set(["here_needs_join", "here_cut_join", "in_stock_chop_join", "cut_join"]);
const JOINED_STATUSES = new Set(["joined", "here_joined"]);

export type ShopMoveLine = {
  kind: string;
  stockStatus: string;
  itemCode?: string;
  vendor?: string | null;
  description?: string | null;
  metalOverride?: number | null;
};

function frameIsJoined(line: ShopMoveLine): boolean {
  if (JOINED_STATUSES.has(line.stockStatus) || line.stockStatus === "here_metal") return true;
  if (line.stockStatus !== "here") return false;
  return looksLikeMetalFrame({
    kind: line.kind,
    itemCode: line.itemCode ?? "",
    vendor: line.vendor,
    description: line.description,
    metalOverride: line.metalOverride,
  });
}

function isFrame(kind: string): boolean {
  return FRAME_KINDS.has(kind as MaterialKind);
}

function isMat(kind: string): boolean {
  return MAT_KINDS.has(kind as MaterialKind);
}

function isPack(kind: string): boolean {
  return PACK_KINDS.has(kind as MaterialKind);
}

function stillOrdered(status: string): boolean {
  return status === "ordered" || status === "backorder";
}

function inHouse(status: string): boolean {
  return statusBucket(status) === "in_house";
}

export function listIndex(listName: string): number {
  return SHOP_LIST_ORDER.indexOf(listName as (typeof SHOP_LIST_ORDER)[number]);
}

export function isInProgressList(listName: string): boolean {
  return (IN_PROGRESS_LISTS as readonly string[]).includes(listName);
}

/**
 * Next shop list after materials are no longer on order.
 * Returns null when the card should stay where it is.
 */
export function shopMoveTarget(listName: string, lines: ShopMoveLine[]): string | null {
  if (!isInProgressList(listName)) return null;
  const frames = lines.filter((line) => isFrame(line.kind));
  if (!frames.length) return null;
  if (lines.some((line) => stillOrdered(line.stockStatus))) return null;

  const mats = lines.filter((line) => isMat(line.kind));
  const packs = lines.filter((line) => isPack(line.kind));
  const matsReady = mats.every((line) => inHouse(line.stockStatus));
  const packsReady = packs.every((line) => inHouse(line.stockStatus));
  if (!matsReady || !packsReady) return null;

  const frame = frames[0];
  let target: string | null = null;
  if (frames.every((line) => CHOP_STATUSES.has(line.stockStatus))) target = CHOP_AND_JOIN_LIST;
  else if (frames.every((line) => frameIsJoined(line))) target = mats.length ? MATTING_LIST : CLOSE_LIST;
  if (!target || !frame) return null;

  const current = listIndex(listName);
  const next = listIndex(target);
  if (current < 0 || next < 0 || current >= next) return null;
  return target;
}

export function shopMoveNote(fromList: string, toList: string): string {
  return `Materials are no longer on order. Moved from ${fromList} to ${toList}.`;
}
