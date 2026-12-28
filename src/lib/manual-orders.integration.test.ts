import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";

const dbFile = path.join(process.cwd(), "data", "manual-order-test.db");
const env = process.env as Record<string, string | undefined>;
const envKeys = ["NODE_ENV", "DATABASE_URL", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "CLOUDFLARE_D1_API_TOKEN"] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, env[key]]));

function removeDb() {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${dbFile}${suffix}`, { force: true });
}

env.NODE_ENV = "development";
env.DATABASE_URL = "file:./data/manual-order-test.db";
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

test("same mat code on two pieces stays two To Order and In Stock lines, and a manual mat joins the list", async () => {
  const { ensureDatabase } = await import("./seed");
  const { get, run } = await import("./db");
  const { getInStock, getToOrder } = await import("./queries");
  const { createManualOrderLine, removeManualOrderLine, toggleManualOrderLine } = await import("./manual-orders");

  await ensureDatabase();
  const matting = await get<{ id: string }>("select id from lists where name = ?", ["Matting"]);
  assert.ok(matting);
  const now = "2026-12-10T18:00:00.000Z";
  for (const piece of [1, 2]) {
    await run(
      `insert into cards (
         id, list_id, position, archived, customer_name, work_order_number, invoice_number,
         piece_index, piece_count, size, origin, created_at, updated_at
       ) values (?, ?, 0, 0, 'Sample Pair', '91001', '31001', ?, 2, '16x20', 'live', ?, ?)`,
      [`card-pair-${piece}`, matting.id, piece, now, now],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 0, 'top_mat', 'C9601', 'Crescent', ?)",
      [`mat-order-${piece}`, `card-pair-${piece}`, piece === 1 ? "not_in_stock" : "in_stock"],
    );
  }
  await run(
    `insert into cards (
       id, list_id, position, archived, customer_name, work_order_number, invoice_number,
       piece_index, piece_count, size, origin, created_at, updated_at
     ) values ('card-other', ?, 0, 0, 'Other Job', '91002', '31002', 1, 1, '16x20', 'live', ?, ?)`,
    [matting.id, now, now],
  );
  await run(
    "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values ('mat-other', 'card-other', 0, 'top_mat', 'C9601', 'Crescent', 'in_stock')",
  );

  const toOrder = await getToOrder();
  const orderLines = toOrder.lines.filter((line) => line.itemCode === "C9601" && !line.manual);
  assert.equal(orderLines.length, 1);
  assert.equal(orderLines[0]?.cardId, "card-pair-1");

  const inStock = await getInStock();
  const stockLines = inStock.lines.filter((line) => line.itemCode === "C9601");
  assert.equal(stockLines.length, 2);
  assert.deepEqual(stockLines.map((line) => line.cardId).sort(), ["card-other", "card-pair-2"]);

  await run(
    "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 1, 'top_mat', 'C9601', 'Crescent', 'not_in_stock')",
    ["mat-order-1b", "card-pair-1"],
  );
  const again = await getToOrder();
  assert.equal(again.lines.filter((line) => line.cardId === "card-pair-1" && line.itemCode === "C9601").length, 2);

  const manualId = await createManualOrderLine(
    { kind: "mat", itemCode: "C9601", vendor: "Crescent", sizeText: "32x40", quantity: "1", workOrderNumber: "91001", customerName: "Sample Pair", note: "mis-cut reorder" },
    { name: "Shop Lead", userId: "test" },
  );
  const withManual = await getToOrder();
  const manual = withManual.lines.find((line) => line.materialId === manualId);
  assert.ok(manual);
  assert.equal(manual?.manual, true);
  assert.equal(manual?.note, "mis-cut reorder");
  assert.equal(manual?.customerName, "Sample Pair");
  assert.equal(manual?.shareNote, "You might be able to share this mat with W.O. 91002 (Other Job)");
  assert.equal(withManual.lines.filter((line) => line.itemCode === "C9601" && !line.manual).length, 2);

  await toggleManualOrderLine(manualId, { name: "Shop Lead", userId: "test" });
  const ordered = await getToOrder();
  assert.equal(ordered.lines.find((line) => line.materialId === manualId)?.stockStatus, "ordered");
  await removeManualOrderLine(manualId);
  const removed = await getToOrder();
  assert.equal(removed.lines.some((line) => line.materialId === manualId), false);
});
