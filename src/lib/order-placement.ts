import { NEW_WORK_ORDERS, ORDER_PLACED, VERIFIED_ORDERS, statusBucket, type MaterialKind } from "@/data/board-schema";
import { isVerifiedOrdersList } from "./board-lists";
import { PACK_KINDS } from "./stock";

export { NEW_WORK_ORDERS, ORDER_PLACED, VERIFIED_ORDERS };

export type PlacementLine = { kind: string; stockStatus: string };

/**
 * Glass and foam are never ordered per job. Everything else must be Order Placed,
 * Backorder, In Stock, Here, or another in-shop status.
 * To Order, Pending, and "Discontinued – not in stock, needs attention" block the move.
 */
export function materialAccounted(line: PlacementLine): boolean {
  if (PACK_KINDS.has(line.kind as MaterialKind)) return true;
  if (line.stockStatus === "discontinued_attention" || line.stockStatus === "needs_human_check") return false;
  const bucket = statusBucket(line.stockStatus);
  return bucket === "in_house" || bucket === "on_order";
}

export function placementDecision(args: {
  listName: string;
  autoOrderPlaced: boolean;
  lines: PlacementLine[];
}): "place" | "return" | "stay" {
  const ready = args.lines.length > 0 && args.lines.every(materialAccounted);
  const blocked = args.lines.some((line) => !materialAccounted(line));
  if (isVerifiedOrdersList(args.listName) && ready) return "place";
  if (args.listName === ORDER_PLACED && args.autoOrderPlaced && blocked) return "return";
  return "stay";
}

export function placementNote(decision: "place" | "return"): string {
  if (decision === "place") {
    return `Every material is Order Placed, in stock, here, or is glass or foam (bought in packs, not per job). Moved from ${VERIFIED_ORDERS} to ${ORDER_PLACED}.`;
  }
  return `A material is To Order, Pending, or discontinued and not in stock. Moved back from ${ORDER_PLACED} to ${VERIFIED_ORDERS}.`;
}
