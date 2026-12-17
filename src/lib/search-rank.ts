/**
 * View order for a board search. Nothing here writes card positions or lists.
 *
 * An exact work-order number is tier 0. A work order that only starts with the
 * typed number is tier 1. Everything else keeps the order it arrived in, which
 * is the column sort when a column is sorted.
 */

const LEADING_WORK_ORDER_MARK = /^(?:w\.?o\.?|#)\s*/i;

export type WorkOrderRankCard = {
  workOrderNumber: string | null;
};

/**
 * The work-order number a search is aiming at.
 * Spaces are ignored around a leading "WO", "W.O.", or "#", and letter case
 * does not matter. "WO 51021", "w.o.51021", and "#51021" all become "51021".
 * A query that is not a number, such as a customer name, returns "".
 */
export function workOrderNeedle(query: string): string {
  let text = query.trim().replace(/\s+/g, " ");
  for (let pass = 0; pass < 3 && LEADING_WORK_ORDER_MARK.test(text); pass += 1) {
    text = text.replace(LEADING_WORK_ORDER_MARK, "").trim();
  }
  return /^\d+$/.test(text) ? text : "";
}

function storedWorkOrder(workOrderNumber: string | null): string {
  return (workOrderNumber ?? "").trim().toLowerCase();
}

/** 0 exact, 1 prefix, 2 anything else. */
export function workOrderMatchTier(workOrderNumber: string | null, query: string): 0 | 1 | 2 {
  const needle = workOrderNeedle(query);
  const order = storedWorkOrder(workOrderNumber);
  if (!needle || !order) return 2;
  if (order === needle) return 0;
  if (order.startsWith(needle)) return 1;
  return 2;
}

export function isExactWorkOrderMatch(workOrderNumber: string | null, query: string): boolean {
  return workOrderMatchTier(workOrderNumber, query) === 0;
}

/**
 * A new array. Exact work-order matches come first, then work orders that
 * start with the query, then the remaining cards in the order given.
 * An empty or non-numeric query leaves that order as it is.
 */
export function rankWorkOrderMatches<T extends WorkOrderRankCard>(cards: readonly T[], query: string): T[] {
  if (!workOrderNeedle(query)) return [...cards];
  return cards
    .map((card, index) => ({ card, index, tier: workOrderMatchTier(card.workOrderNumber, query) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((item) => item.card);
}
