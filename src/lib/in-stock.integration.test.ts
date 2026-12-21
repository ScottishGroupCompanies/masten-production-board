import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { CardError } from "./board-types";

const dbFile = path.join(process.cwd(), "data", "in-stock-pull-test.db");
const env = process.env as Record<string, string | undefined>;
const envKeys = [
  "NODE_ENV",
  "DATABASE_URL",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_D1_DATABASE_ID",
  "CLOUDFLARE_D1_API_TOKEN",
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, env[key]]));

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

env.NODE_ENV = "development";
env.DATABASE_URL = "file:./data/in-stock-pull-test.db";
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

test("in stock pull list keeps active mats and fillets and stores pull marks", async () => {
  const { ensureDatabase } = await import("./seed");
  const { get, run } = await import("./db");
  const { getInStock } = await import("./queries");
  const { toggleInStockPull } = await import("./writes");

  await ensureDatabase();
  const lists = await Promise.all([
    get<{ id: string }>("select id from lists where name = ?", ["Matting"]),
    get<{ id: string }>("select id from lists where name = ?", ["Completed 🎊"]),
    get<{ id: string }>("select id from lists where name = ?", ["Templates"]),
  ]);
  const [matting, completed, templates] = lists;
  assert.ok(matting && completed && templates);

  const now = "2026-12-10T18:00:00.000Z";
  async function insertCard(input: {
    id: string;
    listId: string;
    archived: number;
    customer: string;
    workOrder: string;
    invoice: string;
  }) {
    await run(
      `insert into cards (
         id, list_id, position, archived, customer_name, work_order_number, invoice_number,
         piece_index, piece_count, size, origin, created_at, updated_at
       ) values (?, ?, 0, ?, ?, ?, ?, 1, 1, '16x20', 'live', ?, ?)`,
      [input.id, input.listId, input.archived, input.customer, input.workOrder, input.invoice, now, now],
    );
  }
  async function insertLine(id: string, cardId: string, kind: string, code: string, status: string, vendor = "Crescent") {
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 0, ?, ?, ?, ?)",
      [id, cardId, kind, code, vendor, status],
    );
  }

  await insertCard({
    id: "card-active",
    listId: matting.id,
    archived: 0,
    customer: "Sample Active",
    workOrder: "90001",
    invoice: "30001",
  });
  await insertLine("mat-active", "card-active", "top_mat", "C-1634", "in_stock");
  await insertLine("fillet-active", "card-active", "fillet", "L-88", "in_stock", "Larson");
  await insertLine("frame-active", "card-active", "frame", "LJ-1", "in_stock", "Larson");
  await insertLine("glass-active", "card-active", "glazing", "Museum", "in_stock", "Larson");
  await insertLine("mat-to-order", "card-active", "second_mat", "B-1", "not_in_stock", "Bainbridge");

  await insertCard({
    id: "card-archived",
    listId: matting.id,
    archived: 1,
    customer: "Sample Archived",
    workOrder: "90002",
    invoice: "30002",
  });
  await insertLine("mat-archived", "card-archived", "top_mat", "C-2000", "in_stock");

  await insertCard({
    id: "card-done",
    listId: completed.id,
    archived: 0,
    customer: "Sample Done",
    workOrder: "90003",
    invoice: "30003",
  });
  await insertLine("mat-done", "card-done", "top_mat", "C-3000", "in_stock");

  await insertCard({
    id: "card-template",
    listId: templates.id,
    archived: 0,
    customer: "Sample Template",
    workOrder: "90004",
    invoice: "30004",
  });
  await insertLine("mat-template", "card-template", "top_mat", "C-4000", "in_stock");

  const listed = await getInStock();
  assert.deepEqual(
    listed.lines.map((line) => line.materialId).sort(),
    ["fillet-active", "mat-active"],
  );
  assert.equal(listed.lines.every((line) => line.pulled === false), true);
  assert.equal(listed.lines.find((line) => line.materialId === "mat-active")?.workOrderNumber, "90001");
  assert.equal(listed.lines.find((line) => line.materialId === "mat-active")?.invoiceNumber, "30001");
  assert.equal(listed.lines.find((line) => line.materialId === "mat-active")?.listName, "Matting");
  assert.equal(listed.lines.find((line) => line.materialId === "mat-active")?.orderSize, "32x40");

  const actor = { name: "Shop Lead", userId: "user-shop" };
  await toggleInStockPull("mat-active", actor);
  const afterPull = await getInStock();
  const pulled = afterPull.lines.find((line) => line.materialId === "mat-active");
  assert.equal(pulled?.pulled, true);
  assert.equal(pulled?.pulledBy, "Shop Lead");
  assert.ok(pulled?.pulledAt);
  assert.equal(afterPull.lines[0]?.materialId, "fillet-active");
  assert.equal((await get<{ stock_status: string }>("select stock_status from material_lines where id = ?", ["mat-active"]))?.stock_status, "in_stock");

  await toggleInStockPull("mat-active", actor);
  const reverted = await getInStock();
  assert.equal(reverted.lines.find((line) => line.materialId === "mat-active")?.pulled, false);

  await toggleInStockPull("mat-active", actor);
  await run("delete from material_lines where id = ?", ["mat-active"]);
  await insertLine("mat-rewritten", "card-active", "top_mat", "C1634", "in_stock");
  const afterRewrite = await getInStock();
  assert.equal(afterRewrite.lines.find((line) => line.materialId === "mat-rewritten")?.pulled, true);

  await assert.rejects(() => toggleInStockPull("frame-active", actor), (error: unknown) => {
    assert.ok(error instanceof CardError);
    return true;
  });
  await assert.rejects(() => toggleInStockPull("mat-to-order", actor), (error: unknown) => {
    assert.ok(error instanceof CardError);
    return true;
  });
});
