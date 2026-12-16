import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { CardError } from "./board-types";
import { isStoredPdf, previousOrderPdfs } from "./order-pdf";
import { simplePdf } from "./pdf";

delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
delete process.env.CLOUDFLARE_D1_API_TOKEN;
delete process.env.DATABASE_AUTH_TOKEN;
delete process.env.TURSO_AUTH_TOKEN;
delete process.env.R2_ACCOUNT_ID;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.R2_BUCKET_NAME;
delete process.env.R2_PUBLIC_URL;
process.env.BLOB_READ_WRITE_TOKEN = "";
process.env.DATABASE_URL = "file:./data/order-pdf-test.db";
process.env.INTAKE_API_KEY = "test-intake-key";

const dbFile = path.join(process.cwd(), "data", "order-pdf-test.db");
const actor = { name: "Masten Orders bot", userId: null as string | null };

describe("order PDF replacement plan", () => {
  test("removes earlier PDFs and leaves photos", () => {
    const files = [
      { id: "photo", filename: "art.jpg", mimeType: "image/jpeg", storageKey: "cards/1/art.jpg" },
      { id: "old", filename: "20240.pdf", mimeType: "application/pdf", storageKey: "cards/1/20240.pdf" },
      { id: "scan", filename: "scan.PDF", mimeType: "application/octet-stream", storageKey: "cards/1/scan.PDF" },
    ];
    assert.equal(isStoredPdf(files[0]), false);
    assert.equal(isStoredPdf(files[1]), true);
    assert.equal(isStoredPdf(files[2]), true);
    assert.deepEqual(previousOrderPdfs(files).map((file) => file.id), ["old", "scan"]);
  });
});

describe("replace the order PDF on an existing card", { concurrency: 1 }, () => {
  before(() => {
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}-wal`, { force: true });
    fs.rmSync(`${dbFile}-shm`, { force: true });
  });

  test("updates the card's PDF and keeps uploaded photos", async () => {
    const { ensureDatabase } = await import("./seed");
    const { get, all, run } = await import("./db");
    const { createWorkCard, replaceOrderPdf } = await import("./writes");
    await ensureDatabase();
    const created = await createWorkCard(
      {
        customerName: "Courtney Hubbard",
        phone: "303-555-0140",
        workOrderNumber: "26417",
        invoiceNumber: "20100",
        size: "16x20",
      },
      actor,
    );
    const now = "2026-12-01T00:00:00.000Z";
    await run(
      "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, 1, ?)",
      ["photo-1", created.id, "shop.jpg", "image/jpeg", 10, `${created.id}/shop.jpg`, now],
    );
    await run(
      "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, 0, ?)",
      ["pdf-old", created.id, "20100.pdf", "application/pdf", 20, `${created.id}/20100.pdf`, now],
    );

    await replaceOrderPdf(created.id, { filename: "20100-rev.pdf", mimeType: "application/pdf", bytes: simplePdf("20100", ["revision"]) }, actor);

    const files = await all<{ id: string; filename: string; mime_type: string }>(
      "select id, filename, mime_type from attachments where card_id = ? order by filename",
      [created.id],
    );
    assert.deepEqual(files.map((file) => file.filename), ["20100-rev.pdf", "shop.jpg"]);
    assert.equal(files.find((file) => file.filename === "shop.jpg")?.mime_type, "image/jpeg");
    assert.equal(await get("select id from attachments where id = ?", ["pdf-old"]), undefined);
    const note = await get<{ summary: string }>(
      "select summary from activity where card_id = ? and kind = 'attachment' order by created_at desc limit 1",
      [created.id],
    );
    assert.match(note?.summary ?? "", /replaced the order PDF/);
    assert.match(note?.summary ?? "", /1 photo kept/);

    await assert.rejects(
      () => replaceOrderPdf(created.id, { filename: "shop.png", mimeType: "image/png", bytes: Buffer.from("not-a-pdf") }, actor),
      CardError,
    );
    const still = await all<{ filename: string }>("select filename from attachments where card_id = ?", [created.id]);
    assert.equal(still.some((file) => file.filename === "shop.jpg"), true);
    assert.equal(still.some((file) => file.filename === "20100-rev.pdf"), true);
  });
});
