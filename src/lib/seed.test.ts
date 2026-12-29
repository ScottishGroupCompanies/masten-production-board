import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { LISTS } from "@/data/board-schema";
import { setDatabaseQueryListener } from "./db";
import {
  DATABASE_READY_META_KEY,
  DATABASE_SETUP_VERSION,
  databaseReadyToken,
  ensureDatabase,
  isMissingSchemaError,
  resetDatabaseStartupForTests,
} from "./seed";

const env = process.env as Record<string, string | undefined>;
const envKeys = [
  "NODE_ENV",
  "DATABASE_URL",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_D1_DATABASE_ID",
  "CLOUDFLARE_D1_API_TOKEN",
  "DATABASE_AUTH_TOKEN",
  "TURSO_AUTH_TOKEN",
  "BOARD_FULL_ACCESS_EMAILS",
  "BOARD_VIEW_ONLY_EMAILS",
  "NEXT_PHASE",
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, env[key]]));

const dbFile = path.join(process.cwd(), "data", "startup-fast-path-test.db");
const MARKER_SQL = "select value from meta where key = ?";

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

function restoreEnv() {
  for (const key of envKeys) {
    const value = savedEnv[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
}

env.NODE_ENV = "development";
env.DATABASE_URL = "file:./data/startup-fast-path-test.db";
delete env.CLOUDFLARE_ACCOUNT_ID;
delete env.CLOUDFLARE_D1_DATABASE_ID;
delete env.CLOUDFLARE_D1_API_TOKEN;
delete env.DATABASE_AUTH_TOKEN;
delete env.TURSO_AUTH_TOKEN;
delete env.NEXT_PHASE;
env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test";
env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";

describe("database cold start", { concurrency: 1 }, () => {
  const queries: string[] = [];

  before(() => {
    removeDb();
    resetDatabaseStartupForTests();
    setDatabaseQueryListener((sql) => queries.push(sql));
  });

  after(() => {
    setDatabaseQueryListener(null);
    resetDatabaseStartupForTests();
    restoreEnv();
    removeDb();
  });

  test("treats a missing table as a new database and an overload as a failure", () => {
    assert.equal(isMissingSchemaError(new Error("no such table: meta")), true);
    assert.equal(isMissingSchemaError("no such table: meta"), true);
    assert.equal(isMissingSchemaError(new Error("D1 DB is overloaded. Too many resources consumed within a 10 second window.")), false);
    assert.equal(isMissingSchemaError(new Error("D1 DB is overloaded. Requests queued for too long.")), false);
  });

  test("keeps the same ready token when allowlist addresses are reordered", () => {
    env.BOARD_FULL_ACCESS_EMAILS = "bea@masten.test, ada@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";
    const ordered = databaseReadyToken();
    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test,bea@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";
    assert.equal(databaseReadyToken(), ordered);
    assert.equal(ordered.split("\n")[0], DATABASE_SETUP_VERSION);

    env.BOARD_VIEW_ONLY_EMAILS = "";
    const fullOnly = databaseReadyToken();
    assert.notEqual(fullOnly, ordered);

    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";
    const split = databaseReadyToken();
    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test,mia@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "";
    assert.notEqual(databaseReadyToken(), split);

    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";
  });

  test("runs setup on a fresh database, then a cold start reads one meta row", async () => {
    const { get, run } = await import("./db");
    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "mia@masten.test";
    queries.length = 0;

    await Promise.all([ensureDatabase(), ensureDatabase()]);

    assert.ok(queries.length > 10);
    assert.equal(queries[0], MARKER_SQL);
    assert.ok(queries.some((sql) => sql.includes("insert into meta")));
    assert.equal((await get<{ value: string }>("select value from meta where key = ?", ["completed_monthly_goal"]))?.value, "130");
    assert.ok((await get<{ value: string }>("select value from meta where key = ?", ["completed_counter_started_at"]))?.value);
    assert.ok(queries.some((sql) => sql.includes("lower(trim(kind))")));
    assert.equal(Number((await get<{ n: number }>("select count(*) as n from lists"))?.n), LISTS.length);
    for (const name of ["On Order Sheet", "Verify Mat Before Ordering", "On Spreadsheet"]) {
      assert.equal(await get("select id from lists where name = ?", [name]), undefined);
    }
    assert.equal(LISTS.some((list) => list.name === "On Order Sheet" || list.name === "Verify Mat Before Ordering" || list.name === "On Spreadsheet"), false);
    assert.equal(Number((await get<{ n: number }>("select count(*) as n from labels"))?.n), 50);
    assert.equal(Number((await get<{ n: number }>("select count(*) as n from custom_fields"))?.n), 15);
    assert.equal((await get<{ value: string }>("select value from meta where key = ?", ["schema_version"]))?.value, "1");
    assert.equal((await get<{ value: string }>("select value from meta where key = ?", [DATABASE_READY_META_KEY]))?.value, databaseReadyToken());
    assert.equal((await get<{ role: string }>("select role from users where email = ?", ["ada@masten.test"]))?.role, "admin");
    assert.equal((await get<{ role: string }>("select role from users where email = ?", ["mia@masten.test"]))?.role, "marketing");

    const templates = await get<{ position: number }>("select position from lists where name = ?", ["Templates"]);
    assert.ok(templates);
    const catalogPosition = Number(templates.position);
    await run("update lists set position = ? where name = ?", [999, "Templates"]);
    await run(
      "insert into lists (id, name, position, kind) values (?, ?, ?, ?)",
      ["list-jersey", "Jersey Reduce", 50, "production"],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, ?, ?)",
      ["line-alias", "card-x", 0, "Fillets", "X", "", "in_stock"],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, ?, ?)",
      ["line-frame", "card-x", 1, "frame", "Y", "", "not_in_stock"],
    );

    queries.length = 0;
    await ensureDatabase();
    assert.deepEqual(queries, ["select id, name from lists"]);

    queries.length = 0;
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.deepEqual(queries, [MARKER_SQL, "select id, name from lists"]);
    assert.equal(Number((await get<{ position: number }>("select position from lists where name = ?", ["Templates"]))?.position), 999);
    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["list-jersey"]))?.name, "Jersey Reduce");
    assert.equal((await get<{ kind: string }>("select kind from material_lines where id = ?", ["line-alias"]))?.kind, "Fillets");

    env.BOARD_FULL_ACCESS_EMAILS = "ada@masten.test,mia@masten.test,bea@masten.test";
    env.BOARD_VIEW_ONLY_EMAILS = "";
    queries.length = 0;
    await ensureDatabase();
    assert.ok(queries.length > 10);
    assert.equal(queries[0], MARKER_SQL);
    assert.equal((await get<{ role: string }>("select role from users where email = ?", ["mia@masten.test"]))?.role, "admin");
    assert.equal((await get<{ role: string }>("select role from users where email = ?", ["bea@masten.test"]))?.role, "admin");
    assert.equal((await get<{ role: string }>("select role from users where email = ?", ["ada@masten.test"]))?.role, "admin");
    assert.equal(Number((await get<{ position: number }>("select position from lists where name = ?", ["Templates"]))?.position), catalogPosition);
    assert.equal(await get("select id from lists where id = ?", ["list-jersey"]), undefined);
    assert.equal((await get<{ kind: string }>("select kind from material_lines where id = ?", ["line-alias"]))?.kind, "fillet");
    assert.equal((await get<{ kind: string }>("select kind from material_lines where id = ?", ["line-frame"]))?.kind, "frame");
    assert.equal((await get<{ value: string }>("select value from meta where key = ?", [DATABASE_READY_META_KEY]))?.value, databaseReadyToken());

    queries.length = 0;
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.deepEqual(queries, [MARKER_SQL, "select id, name from lists"]);

    await run(
      "insert into lists (id, name, position, kind) values (?, ?, ?, ?)",
      ["list-jersey", "Jersey Reduce", 50, "production"],
    );
    await run("update material_lines set kind = ? where id = ?", ["fillet(s)", "line-alias"]);
    await run("update lists set position = ? where name = ?", [999, "Templates"]);
    const current = databaseReadyToken();
    const stale = ["0", ...current.split("\n").slice(1)].join("\n");
    await run(
      `insert into meta (key, value) values (?, ?)
       on conflict(key) do update set value = excluded.value`,
      [DATABASE_READY_META_KEY, stale],
    );
    queries.length = 0;
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.ok(queries.length > 10);
    assert.equal(await get("select id from lists where id = ?", ["list-jersey"]), undefined);
    assert.equal((await get<{ kind: string }>("select kind from material_lines where id = ?", ["line-alias"]))?.kind, "fillet");
    assert.equal(Number((await get<{ position: number }>("select position from lists where name = ?", ["Templates"]))?.position), catalogPosition);
    assert.equal((await get<{ value: string }>("select value from meta where key = ?", [DATABASE_READY_META_KEY]))?.value, current);

    await run(
      "insert into lists (id, name, position, kind) values (?, ?, ?, ?)",
      ["list-jersey", "Jersey Reduce", 50, "production"],
    );
    const seen: string[] = [];
    setDatabaseQueryListener((sql) => {
      seen.push(sql);
      throw new Error("D1 DB is overloaded. Too many resources consumed within a 10 second window.");
    });
    resetDatabaseStartupForTests();
    await assert.rejects(() => ensureDatabase(), /Too many resources consumed within a 10 second window/);
    assert.deepEqual(seen, [MARKER_SQL]);
    setDatabaseQueryListener((sql) => queries.push(sql));
    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["list-jersey"]))?.name, "Jersey Reduce");

    queries.length = 0;
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.deepEqual(queries, [MARKER_SQL, "select id, name from lists"]);
    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["list-jersey"]))?.name, "Jersey Reduce");
  });

  test("setup deletes the three empty columns and does not bring them back", async () => {
    const { get, run } = await import("./db");
    const retired = ["On Order Sheet", "Verify Mat Before Ordering", "On Spreadsheet"] as const;
    const now = "2026-12-15T22:00:00.000Z";

    async function staleReadyMarker() {
      const current = databaseReadyToken();
      await run(
        `insert into meta (key, value) values (?, ?)
         on conflict(key) do update set value = excluded.value`,
        [DATABASE_READY_META_KEY, `stale\n${current}`],
      );
      resetDatabaseStartupForTests();
    }

    for (const [index, name] of retired.entries()) {
      await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", [`retired-${index}`, name, index + 1, "production"]);
    }
    const verified = await get<{ id: string }>("select id from lists where name = ?", ["Verified Orders"]);
    assert.ok(verified);
    await run(
      `insert into cards (id, list_id, position, archived, customer_name, origin, created_at, updated_at)
       values (?, ?, 0, 1, 'Archived Trello', 'trello', ?, ?)`,
      ["card-archived-trello", verified.id, now, now],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, ?, ?)",
      ["line-trello-mat", "card-archived-trello", 0, "top_mat", "C9631D", "Crescent", "in_stock"],
    );
    await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", ["list-measure", "Measure Stacked Frame", 80, "production"]);
    await run("update lists set name = ? where name = ?", ["New Work Orders", "Verified Orders"]);

    await staleReadyMarker();
    await ensureDatabase();

    for (const name of retired) {
      assert.equal(await get("select id from lists where name = ?", [name]), undefined);
    }
    assert.equal(await get("select id from lists where name = ?", ["Measure Stacked Frame"]), undefined);
    assert.equal(await get("select id from lists where name = ?", ["New Work Orders"]), undefined);
    const verifiedAfter = await get<{ id: string; name: string }>("select id, name from lists where id = ?", [verified.id]);
    assert.equal(verifiedAfter?.name, "Verified Orders");
    assert.equal(Number((await get<{ archived: number }>("select archived from cards where id = ?", ["card-archived-trello"]))?.archived), 1);
    assert.equal((await get<{ item_code: string }>("select item_code from material_lines where id = ?", ["line-trello-mat"]))?.item_code, "C9631D");
    assert.equal((await get<{ name: string }>("select name from lists where name = ?", ["Re-do's"]))?.name, "Re-do's");

    await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", ["retired-kept", "On Order Sheet", 1, "production"]);
    await run(
      `insert into cards (id, list_id, position, archived, customer_name, origin, created_at, updated_at)
       values (?, ?, 0, 1, 'Kept Order', 'trello', ?, ?)`,
      ["card-kept-order", "retired-kept", now, now],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, ?, ?)",
      ["line-kept-mat", "card-kept-order", 0, "frame", "LJ-510", "", "not_in_stock"],
    );
    await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", ["retired-empty", "On Spreadsheet", 3, "production"]);

    const lines: string[] = [];
    const write = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
      write(...args);
    };
    try {
      await staleReadyMarker();
      await ensureDatabase();
    } finally {
      console.log = write;
    }

    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["retired-kept"]))?.name, "On Order Sheet");
    assert.equal(await get("select id from lists where id = ?", ["retired-empty"]), undefined);
    assert.equal(await get("select id from lists where name = ?", ["Verify Mat Before Ordering"]), undefined);
    assert.equal((await get<{ list_id: string; archived: number }>("select list_id, archived from cards where id = ?", ["card-kept-order"]))?.list_id, "retired-kept");
    assert.equal(Number((await get<{ archived: number }>("select archived from cards where id = ?", ["card-kept-order"]))?.archived), 1);
    assert.equal((await get<{ item_code: string }>("select item_code from material_lines where id = ?", ["line-kept-mat"]))?.item_code, "LJ-510");
    assert.equal(Number((await get<{ archived: number }>("select archived from cards where id = ?", ["card-archived-trello"]))?.archived), 1);
    assert.ok(lines.some((line) => line.includes('Left column "On Order Sheet" in place because it has 1 card(s).')));
    assert.ok(lines.some((line) => line.includes("Removed empty columns: On Spreadsheet")));

    queries.length = 0;
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.deepEqual(queries, [MARKER_SQL, "select id, name from lists"]);
    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["retired-kept"]))?.name, "On Order Sheet");
    assert.equal(await get("select id from lists where name = ?", ["Verify Mat Before Ordering"]), undefined);
    assert.equal(await get("select id from lists where name = ?", ["On Spreadsheet"]), undefined);

    await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", ["retired-restored", "Verify Mat Before Ordering", 4, "production"]);
    await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", ["retired-restored-sheet", "On Spreadsheet", 5, "production"]);
    resetDatabaseStartupForTests();
    await ensureDatabase();
    assert.equal(await get("select id from lists where id = ?", ["retired-restored"]), undefined);
    assert.equal(await get("select id from lists where id = ?", ["retired-restored-sheet"]), undefined);
    assert.equal((await get<{ name: string }>("select name from lists where id = ?", ["retired-kept"]))?.name, "On Order Sheet");
    assert.equal((await get<{ list_id: string }>("select list_id from cards where id = ?", ["card-kept-order"]))?.list_id, "retired-kept");
    assert.equal((await get<{ item_code: string }>("select item_code from material_lines where id = ?", ["line-kept-mat"]))?.item_code, "LJ-510");
  });
});
