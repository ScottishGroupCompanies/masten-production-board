import type { BoardCard } from "./board-types";
import { workOrderNeedle } from "./search-rank";
import { codeKey } from "./stock";

export type CardSearchFilters = {
  q: string;
  label: string;
  assignee: string;
  due: string;
  material: string;
  archived: boolean;
};

/**
 * One trailing D is the discontinued form of the same code (C9810 and C9810D).
 * A single letter D is left alone so it is not treated as a blank code.
 */
function stem(code: string): string {
  return code.length > 1 && code.endsWith("D") ? code.slice(0, -1) : code;
}

function sameMaterialCode(stored: string, typed: string): boolean {
  if (!stored || !typed) return false;
  return stored === typed || stem(stored) === stem(typed);
}

/**
 * True when `query` is the item code people type.
 * Case, spaces, and hyphens are ignored, so C9810 matches C-9810.
 * A code stored beside other words ("C9810 White") still matches.
 * A shorter prefix does not: C981 does not match C9810, and C9810 does not match C98101.
 */
export function materialCodeMatches(itemCode: string, query: string): boolean {
  const typed = codeKey(query);
  if (!typed) return false;
  if (sameMaterialCode(codeKey(itemCode), typed)) return true;
  for (const token of itemCode.split(/[^A-Za-z0-9]+/)) {
    if (sameMaterialCode(codeKey(token), typed)) return true;
  }
  return false;
}

type SearchableCard = Pick<
  BoardCard,
  "customerName" | "workOrderNumber" | "invoiceNumber" | "phone" | "phoneCell" | "phoneHome" | "phoneWork" | "size" | "title" | "materials"
> & { searchText?: string };

/**
 * Case-insensitive substring on customer, work order, invoice, phone numbers, size, and title.
 * Any material item code (mat, frame / moulding, fillet, and the other kinds) can also match.
 * A leading "WO", "W.O.", or "#" is ignored when the rest is a work-order number, so
 * "WO 51021" finds the same cards as "51021".
 */
export function cardMatchesQuery(card: SearchableCard, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  if (queryTextMatches(card, query)) return true;
  const needle = workOrderNeedle(query);
  if (!needle || needle === text) return false;
  return queryTextMatches(card, needle);
}

function queryTextMatches(card: SearchableCard, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return false;
  const haystack = [
    card.customerName,
    card.workOrderNumber,
    card.invoiceNumber,
    card.phone,
    card.phoneCell,
    card.phoneHome,
    card.phoneWork,
    card.size,
    card.title,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (haystack.includes(text)) return true;
  if (card.materials.some((line) => materialCodeMatches(line.itemCode, query))) return true;
  const extra = card.searchText ?? "";
  if (!extra) return false;
  if (extra.toLowerCase().includes(text)) return true;
  return textHasMaterialCode(extra, query);
}

/** Hyphenated codes in a sentence stay one code. Slashes and spaces still separate codes. */
function textHasMaterialCode(text: string, query: string): boolean {
  if (materialCodeMatches(text, query)) return true;
  for (const token of text.split(/[^A-Za-z0-9-]+/)) {
    if (materialCodeMatches(token, query)) return true;
  }
  return false;
}

/** Leftmost column that still has a card after the board filter. */
export function firstVisibleListId(listIds: string[], cards: { listId: string }[]): string | null {
  const present = new Set(cards.map((card) => card.listId));
  return listIds.find((id) => present.has(id)) ?? null;
}

function addDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Board filter. Archived cards are included only when the Archived switch is on. */
export function cardMatchesSearch(card: BoardCard, filters: CardSearchFilters, today: string): boolean {
  if (card.archived !== filters.archived) return false;
  if (filters.q && !cardMatchesQuery(card, filters.q)) return false;
  if (filters.label && !card.labels.some((label) => label.id === filters.label)) return false;
  if (filters.assignee === "none" && card.assignees.length) return false;
  if (filters.assignee && filters.assignee !== "none" && !card.assignees.some((person) => person.id === filters.assignee)) return false;
  if (filters.due === "overdue" && !card.overdue) return false;
  if (filters.due === "week" && !(card.dueDate && card.dueDate >= today && card.dueDate <= addDays(today, 7))) return false;
  if (filters.due === "none" && card.dueDate) return false;
  if (filters.material && !card.materials.some((line) => line.stockStatus === filters.material)) return false;
  return true;
}
