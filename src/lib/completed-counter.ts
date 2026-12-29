import { COMPLETED_LIST_NAME, REDO_LIST_NAME, isRedoAlias, listKey } from "./board-lists";
import { all, get, run, type Tx } from "./db";
import { CardError } from "./board-types";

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

async function readMeta(key: string): Promise<string | null> {
  const row = await get<{ value: string }>("select value from meta where key = ?", [key]);
  return row?.value ?? null;
}

async function writeMeta(key: string, value: string): Promise<void> {
  await run(
    `insert into meta (key, value) values (?, ?)
     on conflict(key) do update set value = excluded.value`,
    [key, value],
  );
}

async function bumpBoardRevision(tx?: Tx): Promise<void> {
  const sql = `insert into meta (key, value) values (?, ?)
     on conflict(key) do update set value = excluded.value`;
  const args = ["board_revision", crypto.randomUUID()];
  if (tx) await tx.run(sql, args);
  else await run(sql, args);
}

export async function readCompletedGoal(): Promise<number> {
  return parseGoal(await readMeta(COMPLETED_GOAL_META_KEY));
}

export async function readDanceGifEnabled(): Promise<boolean> {
  const value = await readMeta(COMPLETED_DANCE_GIF_META_KEY);
  return value !== "0";
}

/**
 * First boot of this counter records the start time and does not backfill
 * cards already sitting in Completed. Later boots leave that stamp alone.
 */
export async function ensureCompletedCounterSetup(): Promise<void> {
  const started = await readMeta(COMPLETED_COUNTER_STARTED_META_KEY);
  if (!started) {
    await writeMeta(COMPLETED_COUNTER_STARTED_META_KEY, new Date().toISOString());
  }
  if ((await readMeta(COMPLETED_GOAL_META_KEY)) == null) {
    await writeMeta(COMPLETED_GOAL_META_KEY, String(DEFAULT_COMPLETED_GOAL));
  }
  if ((await readMeta(COMPLETED_DANCE_GIF_META_KEY)) == null) {
    await writeMeta(COMPLETED_DANCE_GIF_META_KEY, "1");
  }
  await markExistingRedoCards();
  await closeFinishedMonths();
}

async function markExistingRedoCards(): Promise<void> {
  const redoLists = await all<{ id: string; name: string }>("select id, name from lists");
  const redoIds = redoLists.filter((list) => isRedoListName(list.name)).map((list) => list.id);
  if (redoIds.length) {
    const placeholders = redoIds.map(() => "?").join(", ");
    await run(`update cards set went_through_redo = 1 where list_id in (${placeholders})`, redoIds);
  }
  const moves = await all<{ card_id: string; summary: string }>(
    "select card_id, summary from activity where kind = 'moved'",
  );
  const redoCards = new Set<string>();
  for (const move of moves) {
    if (/\bto (Re-do's|Jersey Re-Do's|Jersey Reduce)\b/i.test(move.summary)) redoCards.add(move.card_id);
  }
  for (const cardId of redoCards) {
    await run("update cards set went_through_redo = 1 where id = ?", [cardId]);
  }
}

export async function recordListChangeForCounter(
  tx: Tx,
  args: { cardId: string; fromList: string; toList: string; at?: string },
): Promise<void> {
  const at = args.at ?? new Date().toISOString();
  if (isRedoListName(args.toList) || isRedoListName(args.fromList)) {
    await tx.run("update cards set went_through_redo = 1 where id = ?", [args.cardId]);
    await tx.run("update completed_piece_events set went_through_redo = 1 where card_id = ?", [args.cardId]);
    await refreshMonthTotals(tx, await monthsForCard(tx, args.cardId));
  }
  if (!isCompletedListName(args.toList) || isCompletedListName(args.fromList)) return;

  const started = (await tx.all<{ value: string }>("select value from meta where key = ?", [COMPLETED_COUNTER_STARTED_META_KEY]))[0]
    ?.value ?? null;
  if (started && at < started) return;

  const card = (
    await tx.all<{ went_through_redo: number | null; quality_excluded: number | null }>(
      "select went_through_redo, quality_excluded from cards where id = ?",
      [args.cardId],
    )
  )[0];
  if (!card) return;

  const yearMonth = shopYearMonth(at);
  await tx.run(
    `insert into completed_piece_events (card_id, year_month, first_completed_at, went_through_redo, quality_excluded)
     values (?, ?, ?, ?, ?)
     on conflict(card_id, year_month) do nothing`,
    [
      args.cardId,
      yearMonth,
      at,
      Number(card.went_through_redo) === 1 || isRedoListName(args.fromList) ? 1 : 0,
      Number(card.quality_excluded) === 1 ? 1 : 0,
    ],
  );
  await refreshMonthTotal(tx, yearMonth);
}

async function monthsForCard(tx: Tx, cardId: string): Promise<string[]> {
  const rows = await tx.all<{ year_month: string }>(
    "select distinct year_month from completed_piece_events where card_id = ?",
    [cardId],
  );
  return rows.map((row) => row.year_month);
}

async function refreshMonthTotals(tx: Tx, months: string[]): Promise<void> {
  for (const yearMonth of months) await refreshMonthTotal(tx, yearMonth);
}

export async function refreshMonthTotal(tx: Tx, yearMonth: string): Promise<number> {
  const rows = await tx.all<{ n: number }>(
    `select count(*) as n from completed_piece_events
     where year_month = ? and went_through_redo = 0 and quality_excluded = 0`,
    [yearMonth],
  );
  const count = Number(rows[0]?.n ?? 0);
  const goal = parseGoal((await tx.all<{ value: string }>("select value from meta where key = ?", [COMPLETED_GOAL_META_KEY]))[0]?.value);
  const now = new Date().toISOString();
  await tx.run(
    `insert into completed_month_totals (year_month, piece_count, goal, updated_at)
     values (?, ?, ?, ?)
     on conflict(year_month) do update set piece_count = excluded.piece_count, goal = excluded.goal, updated_at = excluded.updated_at`,
    [yearMonth, count, goal, now],
  );
  return count;
}

/** Snapshot any month that is no longer current so history survives later card edits. */
export async function closeFinishedMonths(now = new Date()): Promise<void> {
  const current = shopYearMonth(now);
  const months = await all<{ year_month: string }>("select distinct year_month from completed_piece_events");
  const stored = await all<{ year_month: string }>("select year_month from completed_month_totals");
  const needed = new Set([...months.map((row) => row.year_month), ...stored.map((row) => row.year_month)]);
  needed.add(current);
  const { transaction } = await import("./db");
  await transaction(async (tx) => {
    for (const yearMonth of needed) {
      if (yearMonth === current) {
        await refreshMonthTotal(tx, yearMonth);
        continue;
      }
      const existing = await tx.all<{ year_month: string }>(
        "select year_month from completed_month_totals where year_month = ?",
        [yearMonth],
      );
      if (!existing[0]) await refreshMonthTotal(tx, yearMonth);
    }
  });
}

export async function getCompletedCounter(now = new Date()): Promise<CompletedCounterView> {
  await closeFinishedMonths(now);
  const yearMonth = shopYearMonth(now);
  const { year, month } = parseYearMonth(yearMonth);
  const goal = await readCompletedGoal();
  const startedAt = await readMeta(COMPLETED_COUNTER_STARTED_META_KEY);
  const danceGifEnabled = await readDanceGifEnabled();
  const current = await get<{ piece_count: number }>(
    "select piece_count from completed_month_totals where year_month = ?",
    [yearMonth],
  );
  const count = Number(current?.piece_count ?? 0);
  const totals = await all<{ year_month: string; piece_count: number; goal: number }>(
    "select year_month, piece_count, goal from completed_month_totals order by year_month desc",
  );
  const historyMonths = totals
    .filter((row) => isHistoryMonth(row.year_month) && row.year_month < yearMonth)
    .map((row) => {
      const parsed = parseYearMonth(row.year_month);
      return {
        yearMonth: row.year_month,
        year: parsed.year,
        month: parsed.month,
        count: Number(row.piece_count),
        goal: Number(row.goal),
      };
    });
  return {
    yearMonth,
    year,
    month,
    count,
    goal,
    goalReached: count >= goal,
    startedAt,
    danceGifEnabled,
    history: groupHistoryByYear(historyMonths),
  };
}

export async function setCompletedGoal(goal: number): Promise<void> {
  if (!Number.isInteger(goal) || goal < 1 || goal > 9999) {
    throw new CardError("Goal must be a whole number from 1 to 9999.");
  }
  await writeMeta(COMPLETED_GOAL_META_KEY, String(goal));
  const { transaction } = await import("./db");
  await transaction(async (tx) => {
    await refreshMonthTotal(tx, shopYearMonth());
    await bumpBoardRevision(tx);
  });
}

export async function setDanceGifEnabled(enabled: boolean): Promise<void> {
  await writeMeta(COMPLETED_DANCE_GIF_META_KEY, enabled ? "1" : "0");
  await bumpBoardRevision();
}

export async function setQualityExcluded(
  cardId: string,
  excluded: boolean,
  actor?: { name: string; userId: string | null },
): Promise<void> {
  const { transaction } = await import("./db");
  await transaction(async (tx) => {
    const card = await tx.all<{ id: string; list_name: string }>(
      "select cards.id, lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.id = ?",
      [cardId],
    );
    if (!card[0]) throw new CardError("Card not found.", 404);
    if (!isCompletedListName(card[0].list_name)) {
      throw new CardError("Quality exclusion is only for a card in Completed.");
    }
    const now = new Date().toISOString();
    await tx.run("update cards set quality_excluded = ?, updated_at = ? where id = ?", [excluded ? 1 : 0, now, cardId]);
    await tx.run("update completed_piece_events set quality_excluded = ? where card_id = ?", [excluded ? 1 : 0, cardId]);
    if (actor) {
      await tx.run(
        "insert into activity (id, card_id, actor_name, actor_user_id, kind, summary, created_at) values (?, ?, ?, ?, ?, ?, ?)",
        [
          crypto.randomUUID(),
          cardId,
          actor.name,
          actor.userId,
          "quality",
          excluded
            ? `${actor.name} marked this completed piece as doesn't count (quality).`
            : `${actor.name} counted this completed piece again.`,
          now,
        ],
      );
    }
    await refreshMonthTotals(tx, await monthsForCard(tx, cardId));
    await bumpBoardRevision(tx);
  });
}
