import { COMPLETED_LIST_NAME, REDO_LIST_NAME, isRedoAlias, listKey } from "./board-lists";

/** Shop calendar. Month boundaries follow America/Denver, including DST. */
export const SHOP_TIME_ZONE = "America/Denver";

export const DEFAULT_COMPLETED_GOAL = 130;
export const COMPLETED_GOAL_META_KEY = "completed_monthly_goal";
export const COMPLETED_COUNTER_STARTED_META_KEY = "completed_counter_started_at";
export const COMPLETED_DANCE_GIF_META_KEY = "completed_dance_gif";

/** Visible history starts here. December 2026 partial counts stay off the log. */
export const HISTORY_START_YEAR_MONTH = "2027-01";

export type CompletedMonthTotal = {
  yearMonth: string;
  year: number;
  month: number;
  count: number;
  goal: number;
};

export type CompletedCounterView = {
  yearMonth: string;
  year: number;
  month: number;
  count: number;
  goal: number;
  goalReached: boolean;
  startedAt: string | null;
  danceGifEnabled: boolean;
  history: { year: number; months: CompletedMonthTotal[] }[];
};

export type CompletionDecision = {
  counts: boolean;
  reason: "ok" | "before-start" | "redo" | "quality";
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function shopYearMonth(when: Date | string = new Date()): string {
  const date = typeof when === "string" ? new Date(when) : when;
  if (Number.isNaN(date.getTime())) throw new Error("Invalid completion time.");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  if (!year || !month) throw new Error("Could not read the shop month.");
  return `${year}-${month}`;
}

export function parseYearMonth(yearMonth: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) throw new Error(`Invalid year-month ${yearMonth}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function monthLabel(yearMonth: string): string {
  const { month } = parseYearMonth(yearMonth);
  return MONTH_NAMES[month - 1] ?? yearMonth;
}

export function shortMonthLabel(yearMonth: string): string {
  return monthLabel(yearMonth).slice(0, 3);
}

/** Months the slim bar can show: stored history, plus the live current month. */
export function counterMonthChoices(
  current: CompletedMonthTotal,
  history: { year: number; months: CompletedMonthTotal[] }[],
): CompletedMonthTotal[] {
  const past = history
    .flatMap((entry) => entry.months)
    .filter((month) => month.yearMonth !== current.yearMonth)
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
  return [...past, current];
}

export function isHistoryMonth(yearMonth: string): boolean {
  return yearMonth >= HISTORY_START_YEAR_MONTH;
}

export function isCompletedListName(name: string): boolean {
  return listKey(name) === listKey(COMPLETED_LIST_NAME) || listKey(name) === "completed";
}

export function isRedoListName(name: string): boolean {
  return listKey(name) === listKey(REDO_LIST_NAME) || isRedoAlias(name);
}

export function parseGoal(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isInteger(n) || n < 1 || n > 9999) return DEFAULT_COMPLETED_GOAL;
  return n;
}

export function completionDecision(input: {
  completedAt: string;
  startedAt: string | null;
  wentThroughRedo: boolean;
  qualityExcluded: boolean;
}): CompletionDecision {
  if (input.startedAt && input.completedAt < input.startedAt) {
    return { counts: false, reason: "before-start" };
  }
  if (input.wentThroughRedo) return { counts: false, reason: "redo" };
  if (input.qualityExcluded) return { counts: false, reason: "quality" };
  return { counts: true, reason: "ok" };
}

export function eventCounts(event: { wentThroughRedo: boolean; qualityExcluded: boolean }): boolean {
  return !event.wentThroughRedo && !event.qualityExcluded;
}

export function uniqueMonthCount(
  events: { cardId: string; yearMonth: string; wentThroughRedo: boolean; qualityExcluded: boolean }[],
  yearMonth: string,
): number {
  const seen = new Set<string>();
  for (const event of events) {
    if (event.yearMonth !== yearMonth) continue;
    if (!eventCounts(event)) continue;
    seen.add(event.cardId);
  }
  return seen.size;
}

export function groupHistoryByYear(months: CompletedMonthTotal[]): { year: number; months: CompletedMonthTotal[] }[] {
  const byYear = new Map<number, CompletedMonthTotal[]>();
  for (const month of months) {
    if (!isHistoryMonth(month.yearMonth)) continue;
    const bucket = byYear.get(month.year) ?? [];
    bucket.push(month);
    byYear.set(month.year, bucket);
  }
  return [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, items]) => ({
      year,
      months: items.sort((a, b) => b.month - a.month),
    }));
}
