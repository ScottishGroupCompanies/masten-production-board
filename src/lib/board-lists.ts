import { NEW_WORK_ORDERS_ALIAS, VERIFIED_ORDERS } from "@/data/board-schema";

/** Column David calls "Re-do's". Older boards used "Jersey Re-Do's" or "Jersey Reduce". */
export const REDO_LIST_NAME = "Re-do's";

export const COMPLETED_LIST_NAME = "Completed 🎊";

/**
 * A card the shop is still working. Completed 🎊 and Ready to be Archived are
 * list kind `done`. Utility columns are not work orders. The archived flag
 * removes a card even when it still sits in a production list.
 */
export function isActiveWorkOrder(listKind: string, archived: boolean): boolean {
  return !archived && listKind === "production";
}

/**
 * Columns David asked to remove, matched loosely so production names line up
 * with the short names in his notes.
 *
 * Measure Stack        → Measure Stacked Frame
 * Past Due Priority    → Past Due - PRIORITY
 * Reed Projects        → Reed Projects
 * New List             → New List
 * Text Message         → Text Messages
 * Estimate/Quote       → Estimates/Quotes
 */
const REMOVED_LIST_KEYS = new Set([
  "measure stack",
  "measure stacked frame",
  "past due priority",
  "reed projects",
  "new list",
  "text message",
  "text messages",
  "estimate quote",
  "estimates quotes",
]);

export function listKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isRemovedList(name: string): boolean {
  return REMOVED_LIST_KEYS.has(listKey(name));
}

/**
 * Columns Jenny approved removing on Dec 15, 2026. Each was empty.
 * Setup must not create them again. An empty copy is deleted. A copy that
 * still has cards stays, cards included.
 * These are board columns, not the material statuses that share two of the names.
 */
const RETIRED_EMPTY_COLUMN_KEYS = new Set([
  "on order sheet",
  "verify mat before ordering",
  "on spreadsheet",
]);

export function isRetiredEmptyColumn(name: string): boolean {
  return RETIRED_EMPTY_COLUMN_KEYS.has(listKey(name));
}

export function isRedoAlias(name: string): boolean {
  const key = listKey(name);
  return key === "jersey reduce" || key === "jersey re dos" || key === "jersey redos" || key === "jersey redo" || key === "jersey re do";
}

/** Trello and older intake calls still say New Work Orders. The stored column is Verified Orders. */
export function isNewWorkOrdersAlias(name: string): boolean {
  return listKey(name) === listKey(NEW_WORK_ORDERS_ALIAS);
}

export function isVerifiedOrdersList(name: string): boolean {
  return listKey(name) === listKey(VERIFIED_ORDERS) || isNewWorkOrdersAlias(name);
}

/** Stored column name. New Work Orders and Verified Orders both become Verified Orders. */
export function canonicalListName(name: string): string {
  return isVerifiedOrdersList(name) ? VERIFIED_ORDERS : name;
}

export function sameListName(a: string, b: string): boolean {
  return canonicalListName(a) === canonicalListName(b);
}
