import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { before, describe, test } from "node:test";
import { CardError } from "./board-types";
import { committedShopDate, isCalendarDate, storedShopDate } from "./card-dates";

delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
delete process.env.CLOUDFLARE_D1_API_TOKEN;
delete process.env.DATABASE_AUTH_TOKEN;
delete process.env.TURSO_AUTH_TOKEN;
process.env.DATABASE_URL = "file:./data/card-dates-test.db";
process.env.ADMIN_EMAIL = "card-dates@masten.test";
process.env.ADMIN_PASSWORD = "card-dates-pass";
process.env.ADMIN_NAME = "Card Dates";
process.env.INTAKE_API_KEY = "test-intake-key";
process.env.BLOB_READ_WRITE_TOKEN = "";
delete process.env.R2_ACCOUNT_ID;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.R2_BUCKET_NAME;
delete process.env.R2_PUBLIC_URL;

const dbFile = path.join(process.cwd(), "data", "card-dates-test.db");
const actor = { name: "Avery Chen", userId: null as string | null };

describe("shop date commits", () => {
  test("keeps a finished calendar day and ignores an incomplete entry", () => {
    assert.equal(committedShopDate("2026-12-05", false), "2026-12-05");
    assert.equal(committedShopDate(" 2024-02-29 ", false), "2024-02-29");
    assert.equal(committedShopDate("", false), null);
    assert.equal(committedShopDate("   ", false), null);
    assert.equal(committedShopDate("", true), undefined);
    assert.equal(committedShopDate("2026-12-05", true), undefined);
    assert.equal(committedShopDate("2026-02-31", false), undefined);
    assert.equal(committedShopDate("2026-02-29", false), undefined);
    assert.equal(committedShopDate("2026-13-01", false), undefined);
    assert.equal(committedShopDate("12/05/2026", false), undefined);
    assert.equal(committedShopDate("2026-1-5", false), undefined);
    assert.equal(isCalendarDate("2024-02-29"), true);
    assert.equal(isCalendarDate("2026-02-29"), false);
    assert.equal(storedShopDate(null), null);
    assert.equal(storedShopDate("2026-11-04"), "2026-11-04");
    assert.throws(() => storedShopDate("yesterday"), CardError);
  });
});

describe("order date writes", { concurrency: 1 }, () => {
  before(() => {
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}-wal`, { force: true });
    fs.rmSync(`${dbFile}-shm`, { force: true });
  });

  test("saves start and due on their own and leaves the rest of the card for Save", async () => {
    const { ensureDatabase } = await import("./seed");
    const { get, all } = await import("./db");
    const { createWorkCard, updateCardDates, updateWorkCard } = await import("./writes");
    await ensureDatabase();

    const created = await createWorkCard(
      {
        customerName: "Date Autosave",
        phone: "303-555-0100",
        size: "16x20",
        dueDate: "2026-11-04",
        startDate: "2026-11-01",
      },
      actor,
    );

    await updateCardDates(created.id, { dueDate: "2026-12-20" }, actor);
    await updateCardDates(created.id, { startDate: "2026-11-18" }, actor);

    const dated = await get<{
      customer_name: string;
      phone: string;
      size: string;
      due_date: string | null;
      start_date: string | null;
      updated_at: string;
    }>("select customer_name, phone, size, due_date, start_date, updated_at from cards where id = ?", [created.id]);
    assert.ok(dated);
    assert.equal(dated.customer_name, "Date Autosave");
    assert.equal(dated.phone, "303-555-0100");
    assert.equal(dated.size, "16x20");
    assert.equal(dated.due_date, "2026-12-20");
    assert.equal(dated.start_date, "2026-11-18");

    const notes = await all<{ summary: string }>(
      "select summary from activity where card_id = ? and kind = 'updated' order by created_at",
      [created.id],
    );
    assert.deepEqual(
      notes.map((note) => note.summary),
      ["Avery Chen updated due date.", "Avery Chen updated start date."],
    );

    const unchangedAt = dated.updated_at;
    await updateCardDates(created.id, { dueDate: "2026-12-20", startDate: "2026-11-18" }, actor);
    const same = await get<{ updated_at: string }>("select updated_at from cards where id = ?", [created.id]);
    assert.equal(same?.updated_at, unchangedAt);

    await updateCardDates(created.id, { dueDate: "" }, actor);
    await updateCardDates(created.id, { startDate: null }, actor);
    const cleared = await get<{ due_date: string | null; start_date: string | null; customer_name: string }>(
      "select due_date, start_date, customer_name from cards where id = ?",
      [created.id],
    );
    assert.equal(cleared?.due_date, null);
    assert.equal(cleared?.start_date, null);
    assert.equal(cleared?.customer_name, "Date Autosave");

    await assert.rejects(() => updateCardDates(created.id, { dueDate: "2026-02-31" }, actor), CardError);
    const afterReject = await get<{ due_date: string | null; customer_name: string }>(
      "select due_date, customer_name from cards where id = ?",
      [created.id],
    );
    assert.equal(afterReject?.due_date, null);
    assert.equal(afterReject?.customer_name, "Date Autosave");

    await updateCardDates(created.id, { dueDate: "2026-12-01", startDate: "2026-11-15" }, actor);
    await updateWorkCard(created.id, { customerName: "Saved With Dates" }, actor);
    const kept = await get<{ customer_name: string; due_date: string | null; start_date: string | null; size: string }>(
      "select customer_name, due_date, start_date, size from cards where id = ?",
      [created.id],
    );
    assert.equal(kept?.customer_name, "Saved With Dates");
    assert.equal(kept?.due_date, "2026-12-01");
    assert.equal(kept?.start_date, "2026-11-15");
    assert.equal(kept?.size, "16x20");

    await updateWorkCard(
      created.id,
      { customerName: "Saved With Dates", dueDate: "2026-12-24", startDate: "2026-12-10", size: "18x24" },
      actor,
    );
    const saved = await get<{ customer_name: string; due_date: string | null; start_date: string | null; size: string }>(
      "select customer_name, due_date, start_date, size from cards where id = ?",
      [created.id],
    );
    assert.equal(saved?.due_date, "2026-12-24");
    assert.equal(saved?.start_date, "2026-12-10");
    assert.equal(saved?.size, "18x24");
    assert.equal(saved?.customer_name, "Saved With Dates");

    await updateCardDates(created.id, { dueDate: "2027-01-06" }, actor);
    await updateCardDates(created.id, { startDate: "2026-12-28" }, actor);
    const both = await get<{ due_date: string | null; start_date: string | null; customer_name: string; size: string }>(
      "select due_date, start_date, customer_name, size from cards where id = ?",
      [created.id],
    );
    assert.equal(both?.due_date, "2027-01-06");
    assert.equal(both?.start_date, "2026-12-28");
    assert.equal(both?.customer_name, "Saved With Dates");
    assert.equal(both?.size, "18x24");

    await assert.rejects(() => updateCardDates("missing-card", { dueDate: "2026-12-01" }, actor), (error: unknown) => {
      assert.ok(error instanceof CardError);
      assert.equal(error.status, 404);
      return true;
    });
  });
});
