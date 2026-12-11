import { COMPLETED_LIST_NAME, REDO_LIST_NAME, isNewWorkOrdersAlias, isRedoAlias, isRemovedList, isVerifiedOrdersList, listKey } from "./board-lists";
import { CardError } from "./board-types";

export const ARCHIVE_LIST_NAME = "Ready to be Archived";

export type ShopList = { id: string; name: string };

export type MappedList = {
  listId: string;
  listName: string;
  archived: boolean;
  unmatched: boolean;
};

/**
 * Map a Trello list name onto a column that already exists.
 * Retired lists and unknown names land in Ready to be Archived, archived,
 * so the import never creates a column.
 */
export function mapImportedList(requested: string | undefined, lists: ShopList[], archived: boolean): MappedList {
  const completed = lists.find((list) => listKey(list.name) === listKey(COMPLETED_LIST_NAME));
  const archive = lists.find((list) => listKey(list.name) === listKey(ARCHIVE_LIST_NAME)) ?? completed;
  if (!archive) {
    throw new CardError("The board is missing Completed and Ready to be Archived.");
  }
  const park = (unmatched: boolean): MappedList => ({
    listId: archive.id,
    listName: archive.name,
    archived: true,
    unmatched,
  });
  const name = requested?.trim() ?? "";
  if (!name || isRemovedList(name)) return park(true);
  if (isRedoAlias(name)) {
    const redo = lists.find((list) => list.name === REDO_LIST_NAME);
    if (redo) return { listId: redo.id, listName: redo.name, archived, unmatched: false };
  }
  if (isNewWorkOrdersAlias(name)) {
    const verified =
      lists.find((list) => isVerifiedOrdersList(list.name) && !isNewWorkOrdersAlias(list.name)) ??
      lists.find((list) => isVerifiedOrdersList(list.name));
    if (verified) return { listId: verified.id, listName: verified.name, archived, unmatched: false };
  }
  const key = listKey(name);
  if (key === "archive" || key === "archived" || key.startsWith("archive ") || key.endsWith(" archived")) {
    return { listId: archive.id, listName: archive.name, archived: true, unmatched: listKey(archive.name) !== key };
  }
  const exact = lists.find((list) => listKey(list.name) === key);
  if (exact) return { listId: exact.id, listName: exact.name, archived, unmatched: false };
  if (completed && /\b(complete|completed|done)\b/.test(key)) {
    return { listId: completed.id, listName: completed.name, archived, unmatched: true };
  }
  return park(true);
}
