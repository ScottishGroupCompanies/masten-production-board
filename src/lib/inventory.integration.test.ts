import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { CardError } from "./board-types";

const dbFile = path.join(process.cwd(), "data", "inventory-test.db");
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
env.DATABASE_URL = "file:./data/inventory-test.db";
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

test("inventory import, list, use, restore, and replace stay idempotent", async () => {
  const { ensureDatabase } = await import("./seed");
  const { get } = await import("./db");
  const {
    AUTOMATION_ACTOR,
    createInventoryItem,
    deleteInventoryItem,
    importInventory,
    listInventory,
    markInventoryUsed,
    restoreInventoryItem,
    addInventoryReservationNote,
    removeInventoryReservationNote,
  } = await import("./inventory");

  await ensureDatabase();
  assert.equal((await get<{ name: string }>("select name from sqlite_master where type = 'table' and name = 'inventory_items'"))?.name, "inventory_items");

  const first = await importInventory(
    {
      replace: true,
      items: [
        {
          kind: "mat",
          vendor: "Crescent",
          code: "C1101",
          size: "32 x 16 5/8",
          source: "mats-in-stock",
          raw: { sheet: "crescent", size: "32 x 16 5/8" },
        },
        {
          kind: "mat",
          vendor: "Crescent",
          code: "C1101",
          size: "32 x 17 1/4",
          source: "mats-in-stock",
        },
        {
          kind: "fillet",
          vendor: "L (Larson)",
          code: "150CG",
          description: "EUROPEAN GOLD",
          width: "1/4",
          availability: "AV",
          pieces: 5,
          stickLengths: "96'' (4 sticks), 60'' (1 stick)",
          totalFootage: "80.3",
          location: "T1",
          source: "fillet-inventory",
        },
        {
          kind: "fillet",
          vendor: "CDNV",
          code: "8171",
          description: "22KT YELLOW GOLD",
          width: "3/8",
          availability: "DISC",
          pieces: 2,
          stickLengths: "35'' (2 sticks)",
          totalFootage: "5.8",
          location: "T6",
        },
      ],
    },
    AUTOMATION_ACTOR,
  );
  assert.equal(first.inserted, 4);
  assert.equal(first.mats, 2);
  assert.equal(first.fillets, 2);
  assert.equal(first.replace, true);

  const listed = await listInventory();
  assert.equal(listed.length, 4);
  assert.equal(listed.filter((item) => item.kind === "mat" && item.code === "C1101").length, 2);
  const fillet = listed.find((item) => item.code === "150CG");
  assert.equal(fillet?.vendor, "Larson");
  assert.equal(fillet?.location, "T1");
  assert.equal(listed.find((item) => item.code === "8171")?.availability, "discontinued");
  assert.equal(listed.find((item) => item.sizeLabel === "32 x 16 5/8")?.createdBy, "automation");

  const again = await importInventory(
    {
      replace: true,
      items: [
        { kind: "mat", vendor: "Crescent", code: "C1101", size: "32 x 16 5/8" },
        { kind: "mat", vendor: "Crescent", code: "C1101", size: "32 x 17 1/4" },
        { kind: "fillet", vendor: "Larson", code: "150CG", width: "1/4", location: "T1", pieces: 5 },
        { kind: "fillet", vendor: "CDNV", code: "8171", width: "3/8", availability: "DISC", location: "T6" },
      ],
    },
    AUTOMATION_ACTOR,
  );
  assert.equal(again.deleted, 4);
  assert.equal(again.inserted, 4);
  assert.equal((await listInventory()).length, 4);

  const matsOnly = await listInventory({ kind: "mat", status: "in_stock", code: "C-1101" });
  assert.equal(matsOnly.length, 2);

  const piece = (await listInventory({ kind: "fillet", code: "150CG" }))[0];
  assert.ok(piece);
  const used = await markInventoryUsed(piece.id, { workOrder: "26596", invoice: "20366", note: "shop pull" }, AUTOMATION_ACTOR);
  assert.equal(used.status, "used");
  assert.equal(used.usedFor, "Used for W.O. 26596 / Inv 20366. shop pull");
  assert.equal(used.updatedBy, "automation");
  assert.equal((await listInventory({ status: "used" })).length, 1);

  const restored = await restoreInventoryItem(piece.id, { name: "Shop Lead", userId: "user-shop" });
  assert.equal(restored.status, "in_stock");
  assert.equal(restored.usedFor, "");

  const created = await createInventoryItem(
    { kind: "mat", vendor: "Artique", code: "A3500", sizeLabel: "28 X 20" },
    { name: "Shop Lead", userId: "user-shop" },
  );
  assert.equal(created.sizeLabel, "28 X 20");
  await deleteInventoryItem(created.id);
  assert.equal((await listInventory({ code: "A3500" })).length, 0);

  await assert.rejects(() => importInventory({ items: [] }), (error: unknown) => {
    assert.ok(error instanceof CardError);
    return true;
  });
  await assert.rejects(() => importInventory({ items: [{ kind: "mat", code: "C1" }] }), (error: unknown) => {
    assert.ok(error instanceof CardError);
    return true;
  });

  const reservedPiece = (await listInventory({ kind: "mat", code: "C1101" }))[0];
  assert.ok(reservedPiece);
  await import("./db").then(({ run }) =>
    run("update inventory_items set notes = ? where id = ?", ["Shelf A", reservedPiece.id]),
  );
  const noted = await addInventoryReservationNote(
    reservedPiece.id,
    { workOrder: "26596", invoice: "20366", customer: "Sample Customer" },
    AUTOMATION_ACTOR,
  );
  assert.equal(noted.status, "in_stock");
  assert.equal(noted.usedFor, "");
  assert.equal(noted.sizeLabel, reservedPiece.sizeLabel);
  assert.match(noted.notes, /^Shelf A\nFor W\.O\. 26596, Inv 20366, Sample Customer \(added \d{1,2}\/\d{1,2} by automation\)$/);
  assert.equal(noted.updatedBy, "automation");

  const notedAgain = await addInventoryReservationNote(
    reservedPiece.id,
    { workOrder: "26596", invoice: "20366", customer: "Sample Customer" },
    AUTOMATION_ACTOR,
  );
  assert.equal(notedAgain.notes, noted.notes);
  assert.equal(notedAgain.updatedAt, noted.updatedAt);

  const reserved = await listInventory({ reservedFor: "26596" });
  assert.equal(reserved.length, 1);
  assert.equal(reserved[0]?.id, reservedPiece.id);
  assert.equal((await listInventory({ reservedFor: "2659" })).length, 0);

  const cleared = await removeInventoryReservationNote(reservedPiece.id, "26596", AUTOMATION_ACTOR);
  assert.equal(cleared.notes, "Shelf A");
  assert.equal(cleared.status, "in_stock");

  await markInventoryUsed(reservedPiece.id, { workOrder: "26596", invoice: "20366" }, AUTOMATION_ACTOR);
  await assert.rejects(
    () => addInventoryReservationNote(reservedPiece.id, { workOrder: "26600", invoice: "20370", customer: "Other" }, AUTOMATION_ACTOR),
    (error: unknown) => {
      assert.ok(error instanceof CardError);
      assert.equal(error.status, 409);
      return true;
    },
  );
  await assert.rejects(
    () => addInventoryReservationNote("missing-id", { workOrder: "26600", invoice: "20370", customer: "Other" }, AUTOMATION_ACTOR),
    (error: unknown) => {
      assert.ok(error instanceof CardError);
      assert.equal(error.status, 404);
      return true;
    },
  );
});
