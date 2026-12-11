import { isNewWorkOrdersAlias, isVerifiedOrdersList, listKey } from "./board-lists";
import { CardError } from "./board-types";
import type { SqlArg } from "./d1";

export type OrderListFilter = {
  list: string | null;
  active: boolean | null;
};

export function parseOrderListQuery(params: URLSearchParams): OrderListFilter {
  const listRaw = params.get("list");
  const list = listRaw?.trim() ? listRaw.trim() : null;
  const activeRaw = params.get("active");
  if (activeRaw === null || activeRaw.trim() === "") return { list, active: null };
  const token = activeRaw.trim().toLowerCase();
  if (token === "true" || token === "1" || token === "yes") return { list, active: true };
  if (token === "false" || token === "0" || token === "no") return { list, active: false };
  throw new CardError("active must be true or false.");
}

export function matchListName<T extends { name: string }>(lists: T[], query: string): T | null {
  const trimmed = query.trim();
  const exact = lists.filter((list) => list.name.toLowerCase() === trimmed.toLowerCase());
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const key = listKey(trimmed);
  if (!key) return null;
  const loose = lists.filter((list) => listKey(list.name) === key);
  if (loose.length === 1) return loose[0];
  if (loose.length > 1) return null;
  if (!isNewWorkOrdersAlias(trimmed)) return null;
  const verified = lists.filter((list) => isVerifiedOrdersList(list.name));
  return verified.length === 1 ? verified[0] : null;
}

/**
 * Active work orders are production lists with archived = 0.
 * active=false is everything else: archived cards, done lists, and utility lists.
 * The list id is bound. Names never go into the SQL text.
 */
export function orderListWhere(filter: { listId: string | null; active: boolean | null }): { clause: string; params: SqlArg[] } {
  const parts: string[] = [];
  const params: SqlArg[] = [];
  if (filter.listId) {
    parts.push("lists.id = ?");
    params.push(filter.listId);
  }
  if (filter.active === true) {
    parts.push("cards.archived = 0");
    parts.push("lists.kind = 'production'");
  } else if (filter.active === false) {
    parts.push("(cards.archived = 1 or lists.kind != 'production')");
  }
  return { clause: parts.length ? `where ${parts.join(" and ")}` : "", params };
}
