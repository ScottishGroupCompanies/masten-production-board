import { openCards, planCardMove, type DragCard, type MovePlan } from "./board-drag";

/**
 * Per-list view sorts. Choosing one only changes render order.
 *
 * There is no timestamp for when a card entered its current list. `updated_at`
 * changes on every edit (materials, dates, notes, archive), and activity rows
 * are not a list-entry clock, so "Time in this list" is not a sort option.
 *
 * Dragging while a list uses a non-manual sort: a card moved in from another
 * list is appended to that list's stored manual order. A drop that stays inside
 * the sorted list is ignored, so the pointer cannot rewrite stored positions
 * to match the view.
 */
export const COLUMN_SORTS = [
  { id: "manual", label: "Manual order" },
  { id: "created-desc", label: "Date created (newest first)" },
  { id: "created-asc", label: "Date created (oldest first)" },
  { id: "name-asc", label: "Customer / card name (A to Z)" },
  { id: "due-asc", label: "Due date (soonest first)" },
] as const;

export type ColumnSort = (typeof COLUMN_SORTS)[number]["id"];

const SORT_IDS = new Set<string>(COLUMN_SORTS.map((item) => item.id));

/** Shown in the column header while that sort is active. Manual has none. */
const SHORT_LABEL: Record<ColumnSort, string | null> = {
  manual: null,
  "created-desc": "Newest first",
  "created-asc": "Oldest first",
  "name-asc": "A to Z",
  "due-asc": "Due date",
};

export const COLUMN_SORT_STORAGE_KEY = "masten-column-sort";

export type SortableCard = {
  id: string;
  position: number;
  customerName: string;
  dueDate: string | null;
  createdAt: string;
};

export function isColumnSort(value: unknown): value is ColumnSort {
  return typeof value === "string" && SORT_IDS.has(value);
}

export function columnSortLabel(sort: ColumnSort): string {
  return COLUMN_SORTS.find((item) => item.id === sort)?.label ?? "Manual order";
}

export function columnSortShortLabel(sort: ColumnSort): string | null {
  return SHORT_LABEL[sort];
}

function tieBreak(a: SortableCard, b: SortableCard): number {
  return a.position - b.position || a.id.localeCompare(b.id);
}

function timestamp(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function compareCreated(direction: "asc" | "desc", a: SortableCard, b: SortableCard): number {
  const left = timestamp(a.createdAt);
  const right = timestamp(b.createdAt);
  if (left == null && right == null) return tieBreak(a, b);
  if (left == null) return 1;
  if (right == null) return -1;
  const delta = direction === "asc" ? left - right : right - left;
  return delta || tieBreak(a, b);
}

function compareName(a: SortableCard, b: SortableCard): number {
  const delta = a.customerName.trim().localeCompare(b.customerName.trim(), undefined, {
    sensitivity: "base",
    numeric: true,
  });
  return delta || tieBreak(a, b);
}

function dueKey(value: string | null): string | null {
  const text = value?.trim() ?? "";
  return text || null;
}

function compareDue(a: SortableCard, b: SortableCard): number {
  const left = dueKey(a.dueDate);
  const right = dueKey(b.dueDate);
  if (left == null && right == null) return tieBreak(a, b);
  if (left == null) return 1;
  if (right == null) return -1;
  if (left < right) return -1;
  if (left > right) return 1;
  return tieBreak(a, b);
}

export function compareColumnCards(sort: ColumnSort, a: SortableCard, b: SortableCard): number {
  if (sort === "created-desc") return compareCreated("desc", a, b);
  if (sort === "created-asc") return compareCreated("asc", a, b);
  if (sort === "name-asc") return compareName(a, b);
  if (sort === "due-asc") return compareDue(a, b);
  return tieBreak(a, b);
}

/** A new array in view order. Card positions are left as stored. */
export function sortColumnCards<T extends SortableCard>(cards: readonly T[], sort: ColumnSort): T[] {
  return [...cards].sort((a, b) => compareColumnCards(sort, a, b));
}

export function readColumnSorts(storage: { getItem(key: string): string | null } | null): Record<string, ColumnSort> {
  if (!storage) return {};
  const raw = storage.getItem(COLUMN_SORT_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const sorts: Record<string, ColumnSort> = {};
    for (const [listId, value] of Object.entries(parsed)) {
      if (!listId || !isColumnSort(value) || value === "manual") continue;
      sorts[listId] = value;
    }
    return sorts;
  } catch {
    return {};
  }
}

export function writeColumnSorts(
  storage: { setItem(key: string, value: string): void },
  sorts: Record<string, ColumnSort>,
): void {
  const stored: Record<string, ColumnSort> = {};
  for (const [listId, value] of Object.entries(sorts)) {
    if (!listId || !isColumnSort(value) || value === "manual") continue;
    stored[listId] = value;
  }
  storage.setItem(COLUMN_SORT_STORAGE_KEY, JSON.stringify(stored));
}

export function planMoveWithColumnSort(args: {
  cards: DragCard[];
  activeId: string;
  overId: string;
  pointerY: number | null;
  midY: (id: string) => number | null;
  sortFor: (listId: string) => ColumnSort;
}): MovePlan | null {
  const plan = planCardMove(args);
  if (!plan) return null;
  if (args.sortFor(plan.destListId) === "manual") return plan;

  const active = args.cards.find((card) => card.id === args.activeId);
  if (!active || active.listId === plan.destListId) return null;

  const destIds = openCards(args.cards, plan.destListId).map((card) => card.id);
  const sourceIds = openCards(args.cards, active.listId)
    .filter((card) => card.id !== active.id)
    .map((card) => card.id);
  return {
    destListId: plan.destListId,
    index: destIds.length,
    groups: [
      { listId: plan.destListId, cardIds: [...destIds, active.id] },
      { listId: active.listId, cardIds: sourceIds },
    ],
  };
}
