import { NEW_WORK_ORDERS, ORDER_PLACED, VERIFIED_ORDERS, statusBucket, type MaterialKind } from "@/data/board-schema";
import { isVerifiedOrdersList } from "./board-lists";
import { PACK_KINDS } from "./stock";

export { NEW_WORK_ORDERS, ORDER_PLACED, VERIFIED_ORDERS };

export type PlacementLine = {
  kind: string;
  stockStatus: string;
  /** In Stock pull mark. Counts as covered even though the stock status stays In Stock. */
  pulled?: boolean;
};

function isPack(kind: string): boolean {
  return PACK_KINDS.has(kind as MaterialKind);
}

function isOrdered(status: string): boolean {
  return status === "ordered" || status === "backorder";
}

/**
 * Covered without being ordered: In Stock, Pulled, Here, customer-provided,
 * joined/chop, and the other in-shop statuses. Glass and foam are bought in packs.
 * Pending and discontinued-attention still block the move.
 */
export function materialCovered(line: PlacementLine): boolean {
  if (isPack(line.kind)) return true;
  if (line.pulled) return true;
  if (line.stockStatus === "discontinued_attention" || line.stockStatus === "needs_human_check") return false;
  return statusBucket(line.stockStatus) === "in_house";
}

/** Ordered, backordered, or otherwise already covered. */
export function materialAccounted(line: PlacementLine): boolean {
  if (isOrdered(line.stockStatus)) return true;
  return materialCovered(line);
}

export function placementDecision(args: {
  listName: string;
  autoOrderPlaced: boolean;
  lines: PlacementLine[];
}): "place" | "return" | "stay" {
  const blocked = args.lines.some((line) => !materialAccounted(line));
  const anyOrdered = args.lines.some((line) => isOrdered(line.stockStatus));
  const ready = args.lines.length > 0 && anyOrdered && args.lines.every(materialAccounted);
  if (isVerifiedOrdersList(args.listName) && ready) return "place";
  if (args.listName === ORDER_PLACED && args.autoOrderPlaced && blocked) return "return";
  return "stay";
}

export function placementNote(decision: "place" | "return"): string {
  if (decision === "place") {
    return `Every material that needed ordering is Order Placed, and the rest are in stock, pulled, here, or otherwise covered. Moved from ${VERIFIED_ORDERS} to ${ORDER_PLACED}.`;
  }
  return `A material is To Order, Pending, or discontinued and not in stock. Moved back from ${ORDER_PLACED} to ${VERIFIED_ORDERS}.`;
}
