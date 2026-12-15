import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { CardError } from "./board-types";

const dbFile = path.join(process.cwd(), "data", "mat-in-use-test.db");
const env = process.env as Record<string, string | undefined>;
const envKeys = [
  "NODE_ENV",
  "DATABASE_URL",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_D1_DATABASE_ID",
  "CLOUDFLARE_D1_API_TOKEN",
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD",
  "ADMIN_NAME",
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, env[key]]));

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

env.NODE_ENV = "development";
env.DATABASE_URL = "file:./data/mat-in-use-test.db";
env.ADMIN_EMAIL = "mat-in-use-test@masten.test";
env.ADMIN_PASSWORD = "test-password-123";
env.ADMIN_NAME = "Mat test";
delete env.CLOUDFLARE_ACCOUNT_ID;
delete env.CLOUDFLARE_D1_DATABASE_ID;
delete env.CLOUDFLARE_D1_API_TOKEN;
removeDb();

after(() => {
  for (const key of envKeys) {
    const value = savedEnv[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  removeDb();
});

test("sqlite intake reads return active mats and filter orders", async () => {
  const { ensureDatabase } = await import("./seed");
  const { get, run } = await import("./db");
  const { readMatsInUse, readOrderList } = await import("./intake");

  await ensureDatabase();
  const lists = await Promise.all([
    get<{ id: string; kind: string }>("select id, kind from lists where name = ?", ["Matting"]),
    get<{ id: string; kind: string }>("select id, kind from lists where name = ?", ["Completed 🎊"]),
    get<{ id: string; kind: string }>("select id, kind from lists where name = ?", ["Ready to be Archived"]),
    get<{ id: string; kind: string }>("select id, kind from lists where name = ?", ["Templates"]),
  ]);
  const [matting, completed, ready, templates] = lists;
  assert.ok(matting && completed && ready && templates);
  assert.equal(matting.kind, "production");
  assert.equal(completed.kind, "done");
  assert.equal(ready.kind, "done");
  assert.equal(templates.kind, "utility");

  const now = "2026-12-10T18:00:00.000Z";
  async function insertCard(input: {
    id: string;
    listId: string;
    archived: number;
    customer: string;
    workOrder: string;
    invoice: string;
    size: string;
    origin?: string;
  }) {
    await run(
      `insert into cards (
         id, list_id, position, archived, customer_name, work_order_number, invoice_number,
         piece_index, piece_count, size, origin, created_at, updated_at
       ) values (?, ?, 0, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?)`,
      [
        input.id,
        input.listId,
        input.archived,
        input.customer,
        input.workOrder,
        input.invoice,
        input.size,
        input.origin ?? "live",
        now,
        now,
      ],
    );
  }
  async function insertMat(id: string, cardId: string, position: number, kind: string, code: string, status: string) {
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, ?, ?, ?, '', ?)",
      [id, cardId, position, kind, code, status],
    );
  }

  await insertCard({
    id: "card-helen",
    listId: matting.id,
    archived: 0,
    customer: "Helen Park",
    workOrder: "26530",
    invoice: "20250",
    size: "16x20",
  });
  await insertMat("mat-helen", "card-helen", 0, "top_mat", "C9631D", "in_stock");
  await insertMat("frame-helen", "card-helen", 1, "frame", "C9631", "not_in_stock");

  await insertCard({
    id: "card-done",
    listId: completed.id,
    archived: 0,
    customer: "Done Customer",
    workOrder: "10001",
    invoice: "10001",
    size: "8x10",
    origin: "trello",
  });
  await insertMat("mat-done", "card-done", 0, "top_mat", "C9631", "here");

  await insertCard({
    id: "card-ready",
    listId: ready.id,
    archived: 1,
    customer: "Ready Customer",
    workOrder: "10002",
    invoice: "10002",
    size: "8x10",
    origin: "trello",
  });
  await insertMat("mat-ready", "card-ready", 0, "top_mat", "B8471", "in_stock");

  await insertCard({
    id: "card-archived",
    listId: matting.id,
    archived: 1,
    customer: "Archived Customer",
    workOrder: "10003",
    invoice: "10003",
    size: "11x14",
    origin: "trello",
  });
  await insertMat("mat-archived", "card-archived", 0, "top_mat", "B8471D", "in_stock");

  await insertCard({
    id: "card-template",
    listId: templates.id,
    archived: 0,
    customer: "Template",
    workOrder: "10004",
    invoice: "10004",
    size: "5x7",
  });
  await insertMat("mat-template", "card-template", 0, "second_mat", "C9631", "in_stock");

  await insertCard({
    id: "card-open-history",
    listId: matting.id,
    archived: 0,
    customer: "Open History",
    workOrder: "10005",
    invoice: "10005",
    size: "12x16",
    origin: "trello",
  });
  await insertMat("mat-open-history", "card-open-history", 0, "top_mat", "H2200", "in_stock");

  const mats = await readMatsInUse("http://127.0.0.1:4471/api/intake/materials/in-use?codes=C9631,B8471,H2200");
  assert.equal(mats.codes[0]?.inUse, true);
  assert.deepEqual(
    mats.codes[0]?.cards.map((card) => card.workOrderNumber),
    ["26530"],
  );
  assert.equal(mats.codes[0]?.cards[0]?.customerName, "Helen Park");
  assert.equal(mats.codes[0]?.cards[0]?.list, "Matting");
  assert.equal(mats.codes[0]?.cards[0]?.finishedSize, "16x20");
  assert.deepEqual(
    mats.codes[0]?.cards[0]?.materials.map((line) => line.itemCode),
    ["C9631D"],
  );
  assert.equal(mats.codes[0]?.cards[0]?.materials[0]?.status, "In Stock");
  assert.equal(mats.codes[0]?.cards[0]?.materials[0]?.size, "32x40");
  assert.equal(mats.codes[1]?.inUse, false);
  assert.equal(mats.codes[2]?.inUse, true);
  assert.deepEqual(
    mats.codes[2]?.cards.map((card) => card.workOrderNumber),
    ["10005"],
  );

  const openMatting = await readOrderList("http://127.0.0.1:4471/api/intake/orders?list=matting&active=true");
  assert.equal(openMatting.list, "Matting");
  assert.equal(openMatting.active, true);
  assert.deepEqual(
    openMatting.orders.map((order) => order.workOrderNumber).sort(),
    ["10005", "26530"],
  );

  const completedOnly = await readOrderList("http://127.0.0.1:4471/api/intake/orders?list=completed&active=true");
  assert.equal(completedOnly.list, "Completed 🎊");
  assert.deepEqual(completedOnly.orders, []);

  const finished = await readOrderList("http://127.0.0.1:4471/api/intake/orders?list=Ready%20to%20be%20Archived&active=false");
  assert.equal(finished.list, "Ready to be Archived");
  assert.deepEqual(
    finished.orders.map((order) => order.customerName),
    ["Ready Customer"],
  );

  await assert.rejects(
    () => readOrderList("http://127.0.0.1:4471/api/intake/orders?list=Not%20a%20column"),
    (error: unknown) => error instanceof CardError && error.status === 400,
  );

  const byAlias = await readOrderList("http://127.0.0.1:4471/api/intake/orders?list=New%20Work%20Orders&active=true");
  assert.equal(byAlias.list, "Verified Orders");
  const byName = await readOrderList("http://127.0.0.1:4471/api/intake/orders?list=Verified%20Orders");
  assert.equal(byName.list, "Verified Orders");

  const column = await get<{ id: string; name: string; position: number }>(
    "select id, name, position from lists where name = ?",
    ["Verified Orders"],
  );
  assert.ok(column);
  assert.equal(Number(column.position), 0);
  const second = await get<{ name: string }>("select name from lists where position = 1");
  assert.equal(second?.name, "Order(s) Placed");

  await run("update cards set list_id = ? where id = ?", [column.id, "card-helen"]);
  await run("update lists set name = ? where id = ?", ["New Work Orders", column.id]);
  const { renameVerifiedOrdersList } = await import("./board-maintenance");
  assert.equal(await renameVerifiedOrdersList(), true);
  const renamed = await get<{ id: string; name: string; position: number }>(
    "select id, name, position from lists where id = ?",
    [column.id],
  );
  assert.equal(renamed?.id, column.id);
  assert.equal(renamed?.name, "Verified Orders");
  assert.equal(Number(renamed?.position), 0);
  const helen = await get<{ list_id: string }>("select list_id from cards where id = ?", ["card-helen"]);
  assert.equal(helen?.list_id, column.id);
  assert.equal(await renameVerifiedOrdersList(), false);

  await run("update lists set name = ? where id = ?", ["New Work Orders", column.id]);
  await run("insert into lists (id, name, position, kind) values (?, ?, ?, ?)", [
    "list-verified-orders-dup",
    "Verified Orders",
    50,
    "production",
  ]);
  await run("update cards set list_id = ? where id = ?", ["list-verified-orders-dup", "card-helen"]);
  assert.equal(await renameVerifiedOrdersList(), true);
  const kept = await get<{ id: string; name: string; position: number }>(
    "select id, name, position from lists where name = ?",
    ["Verified Orders"],
  );
  assert.equal(kept?.id, column.id);
  assert.equal(Number(kept?.position), 0);
  const helenAfter = await get<{ list_id: string }>("select list_id from cards where id = ?", ["card-helen"]);
  assert.equal(helenAfter?.list_id, column.id);
  assert.equal(await get("select id from lists where id = ?", ["list-verified-orders-dup"]), undefined);
  const listCount = await get<{ n: number }>("select count(*) as n from lists");
  assert.equal(Number(listCount?.n), 16);
  assert.equal((await get<{ name: string }>("select name from lists where position = 1"))?.name, "Order(s) Placed");
});
