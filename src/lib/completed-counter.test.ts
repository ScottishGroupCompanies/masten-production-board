import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import {
  DEFAULT_COMPLETED_GOAL,
  HISTORY_START_YEAR_MONTH,
  completionDecision,
  eventCounts,
  groupHistoryByYear,
  counterMonthChoices,
  isHistoryMonth,
  parseGoal,
  shopYearMonth,
  shortMonthLabel,
  uniqueMonthCount,
} from "./completed-counter";

describe("completed counter month rules", () => {
  test("uses America/Denver so a UTC evening can still be the previous shop day", () => {
    // 2027-02-01 06:30 UTC is 2027-01-31 23:30 in Denver (MST, UTC-7).
    assert.equal(shopYearMonth("2027-02-01T06:30:00.000Z"), "2027-01");
    // 2027-02-01 07:00 UTC is 2027-02-01 00:00 in Denver.
    assert.equal(shopYearMonth("2027-02-01T07:00:00.000Z"), "2027-02");
  });

  test("resets at the Denver month boundary, including daylight saving", () => {
    // March 2027: DST starts March 14. April 1 05:30 UTC is still March 31 23:30 MDT (UTC-6).
    assert.equal(shopYearMonth("2027-04-01T05:30:00.000Z"), "2027-03");
    assert.equal(shopYearMonth("2027-04-01T06:00:00.000Z"), "2027-04");
  });

  test("history log starts in January 2027 and drops December 2026", () => {
    assert.equal(HISTORY_START_YEAR_MONTH, "2027-01");
    assert.equal(isHistoryMonth("2026-12"), false);
    assert.equal(isHistoryMonth("2027-01"), true);
    const grouped = groupHistoryByYear([
      { yearMonth: "2026-12", year: 2026, month: 12, count: 40, goal: 130 },
      { yearMonth: "2027-01", year: 2027, month: 1, count: 98, goal: 130 },
      { yearMonth: "2027-02", year: 2027, month: 2, count: 110, goal: 130 },
      { yearMonth: "2028-01", year: 2028, month: 1, count: 90, goal: 140 },
    ]);
    assert.deepEqual(
      grouped.map((entry) => [entry.year, entry.months.map((month) => month.yearMonth)]),
      [
        [2028, ["2028-01"]],
        [2027, ["2027-02", "2027-01"]],
      ],
    );
  });

  test("month selector lists stored history and the live current month", () => {
    assert.equal(shortMonthLabel("2026-12"), "Dec");
    assert.equal(shortMonthLabel("2027-01"), "Jan");
    const choices = counterMonthChoices(
      { yearMonth: "2027-03", year: 2027, month: 3, count: 12, goal: 130 },
      [
        {
          year: 2027,
          months: [
            { yearMonth: "2027-02", year: 2027, month: 2, count: 110, goal: 130 },
            { yearMonth: "2027-01", year: 2027, month: 1, count: 98, goal: 130 },
          ],
        },
      ],
    );
    assert.deepEqual(
      choices.map((month) => [month.yearMonth, month.count, month.goal]),
      [
        ["2027-01", 98, 130],
        ["2027-02", 110, 130],
        ["2027-03", 12, 130],
      ],
    );
  });

  test("goal defaults to 130 and rejects junk", () => {
    assert.equal(parseGoal(null), DEFAULT_COMPLETED_GOAL);
    assert.equal(parseGoal("130"), 130);
    assert.equal(parseGoal("0"), DEFAULT_COMPLETED_GOAL);
    assert.equal(parseGoal("abc"), DEFAULT_COMPLETED_GOAL);
  });
});

describe("completed counter exclusions and unique cards", () => {
  test("does not count redo cards, quality rejects, or completions from before the start stamp", () => {
    assert.deepEqual(
      completionDecision({
        completedAt: "2027-01-10T18:00:00.000Z",
        startedAt: "2027-01-01T07:00:00.000Z",
        wentThroughRedo: false,
        qualityExcluded: false,
      }),
      { counts: true, reason: "ok" },
    );
    assert.equal(
      completionDecision({
        completedAt: "2026-12-20T18:00:00.000Z",
        startedAt: "2026-12-29T19:00:00.000Z",
        wentThroughRedo: false,
        qualityExcluded: false,
      }).reason,
      "before-start",
    );
    assert.equal(
      completionDecision({
        completedAt: "2027-01-10T18:00:00.000Z",
        startedAt: "2027-01-01T07:00:00.000Z",
        wentThroughRedo: true,
        qualityExcluded: false,
      }).reason,
      "redo",
    );
    assert.equal(
      completionDecision({
        completedAt: "2027-01-10T18:00:00.000Z",
        startedAt: "2027-01-01T07:00:00.000Z",
        wentThroughRedo: false,
        qualityExcluded: true,
      }).reason,
      "quality",
    );
  });

  test("counts each card once per month even if it leaves Completed and comes back", () => {
    const events = [
      { cardId: "a", yearMonth: "2027-01", wentThroughRedo: false, qualityExcluded: false },
      { cardId: "a", yearMonth: "2027-01", wentThroughRedo: false, qualityExcluded: false },
      { cardId: "b", yearMonth: "2027-01", wentThroughRedo: false, qualityExcluded: false },
      { cardId: "c", yearMonth: "2027-01", wentThroughRedo: true, qualityExcluded: false },
      { cardId: "d", yearMonth: "2027-01", wentThroughRedo: false, qualityExcluded: true },
      { cardId: "a", yearMonth: "2027-02", wentThroughRedo: false, qualityExcluded: false },
    ];
    assert.equal(uniqueMonthCount(events, "2027-01"), 2);
    assert.equal(uniqueMonthCount(events, "2027-02"), 1);
    assert.equal(eventCounts({ wentThroughRedo: true, qualityExcluded: false }), false);
  });
});

const dbFile = path.join(process.cwd(), "data", "completed-counter-test.db");
const env = process.env as Record<string, string | undefined>;
const envKeys = ["NODE_ENV", "DATABASE_URL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_D1_API_TOKEN"] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, env[key]]));

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

describe("completed counter database", { concurrency: 1 }, () => {
  before(() => {
    env.NODE_ENV = "development";
    env.DATABASE_URL = "file:./data/completed-counter-test.db";
    delete env.CLOUDFLARE_ACCOUNT_ID;
    delete env.CLOUDFLARE_D1_DATABASE_ID;
    delete env.CLOUDFLARE_D1_API_TOKEN;
    removeDb();
  });

  after(() => {
    for (const key of envKeys) {
      const value = savedEnv[key];
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
    removeDb();
  });

  test("records unique completions, skips redo and quality, and does not backfill", async () => {
    const { ensureDatabase, resetDatabaseStartupForTests } = await import("./seed");
    const { get, run } = await import("./db");
    const { createWorkCard, moveCard } = await import("./writes");
    const { getCompletedCounter, setQualityExcluded, COMPLETED_COUNTER_STARTED_META_KEY } = await import("./completed-counter");
    const { COMPLETED_LIST_NAME, REDO_LIST_NAME } = await import("./board-lists");

    resetDatabaseStartupForTests();
    await ensureDatabase();

    const actor = { name: "Avery", userId: null };
    const first = await createWorkCard({ customerName: "Count Me", listName: "Matting" }, actor);
    const redo = await createWorkCard({ customerName: "Redo Piece", listName: "Matting" }, actor);
    const quality = await createWorkCard({ customerName: "Miscut", listName: "Matting" }, actor);

    // Completions before the start stamp must not count, and setup does not backfill.
    await run("update meta set value = ? where key = ?", ["2099-01-01T00:00:00.000Z", COMPLETED_COUNTER_STARTED_META_KEY]);
    const alreadyDone = await createWorkCard({ customerName: "Already Done", listName: COMPLETED_LIST_NAME }, actor);
    await moveCard(alreadyDone.id, "Matting", actor);
    await moveCard(alreadyDone.id, COMPLETED_LIST_NAME, actor);
    assert.equal(
      Number((await get<{ n: number }>("select count(*) as n from completed_piece_events where card_id = ?", [alreadyDone.id]))?.n),
      0,
    );

    await run("update meta set value = ? where key = ?", ["2020-01-01T00:00:00.000Z", COMPLETED_COUNTER_STARTED_META_KEY]);

    await moveCard(first.id, COMPLETED_LIST_NAME, actor);
    await moveCard(first.id, "Matting", actor);
    await moveCard(first.id, COMPLETED_LIST_NAME, actor);

    await moveCard(redo.id, REDO_LIST_NAME, actor);
    await moveCard(redo.id, COMPLETED_LIST_NAME, actor);

    await moveCard(quality.id, COMPLETED_LIST_NAME, actor);
    await setQualityExcluded(quality.id, true);

    const counter = await getCompletedCounter();
    assert.equal(counter.count, 1);
    assert.equal(
      Number((await get<{ n: number }>("select count(*) as n from completed_piece_events where card_id = ?", [first.id]))?.n),
      1,
    );
    assert.equal(
      Number((await get<{ went_through_redo: number }>("select went_through_redo from cards where id = ?", [redo.id]))?.went_through_redo),
      1,
    );
    assert.equal(
      Number((await get<{ quality_excluded: number }>("select quality_excluded from completed_piece_events where card_id = ?", [quality.id]))?.quality_excluded),
      1,
    );

    await setQualityExcluded(quality.id, false);
    const afterRestore = await getCompletedCounter();
    assert.equal(afterRestore.count, 2);

    // A finished month keeps its stored total when a later quality edit lands.
    await run(
      `insert into completed_piece_events (card_id, year_month, first_completed_at, went_through_redo, quality_excluded)
       values (?, '2026-11', '2026-11-12T18:00:00.000Z', 0, 0)`,
      [quality.id],
    );
    await run(
      `insert into completed_month_totals (year_month, piece_count, goal, updated_at)
       values ('2026-11', 4, 130, '2026-12-01T07:00:00.000Z')`,
    );
    await setQualityExcluded(quality.id, true);
    assert.equal(
      Number((await get<{ piece_count: number }>("select piece_count from completed_month_totals where year_month = '2026-11'"))?.piece_count),
      4,
    );
    assert.equal((await getCompletedCounter()).count, 1);
  });
});
