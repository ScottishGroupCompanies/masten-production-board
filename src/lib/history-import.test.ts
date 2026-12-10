import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { before, describe, test } from "node:test";
import type { Actor } from "./board-types";

delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
delete process.env.CLOUDFLARE_D1_API_TOKEN;
delete process.env.DATABASE_AUTH_TOKEN;
delete process.env.TURSO_AUTH_TOKEN;
process.env.DATABASE_URL = "file:./data/history-import-test.db";
process.env.ADMIN_EMAIL = "history-import@masten.test";
process.env.ADMIN_PASSWORD = "history-import-pass";
process.env.ADMIN_NAME = "History Import";
process.env.BLOB_READ_WRITE_TOKEN = "";

const dbFile = path.join(process.cwd(), "data", "history-import-test.db");
const actor: Actor = { name: "Masten Orders bot", userId: null };

type Row = Record<string, unknown>;

describe("historical import", { concurrency: 1 }, () => {
  before(async () => {
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}-wal`, { force: true });
    fs.rmSync(`${dbFile}-shm`, { force: true });
    const { ensureDatabase } = await import("./seed");
    await ensureDatabase();
  });

  test("imports Trello history without duplicating, overwriting live cards, or running automations", async () => {
    const { all, get, run, transaction } = await import("./db");
    const { importHistory } = await import("./history-import");
    const { createWorkCard, reconcileOrderPlacement } = await import("./writes");
    const { upsertOrder } = await import("./intake");
    const { applyStockCheck } = await import("./stock-sync");
    const { renumberSharedInvoices } = await import("./invoice-numbering");
    const { simplePdf } = await import("./pdf");
    const { readUpload } = await import("./storage");
    const { getClients } = await import("./queries");

    const beforeCards = await get<{ n: number }>("select count(*) as n from cards");
    const preview = await importHistory(
      {
        dryRun: true,
        cards: [
          {
            trelloId: "dry-1",
            title: "Dry Run W.O.1 Inv.1 (1/1) 8x10 303-555-0100",
            list: "Vintage Jobs",
            attachments: [{ filename: "1.pdf", url: "https://files.example.com/1.pdf" }],
          },
        ],
      },
      { fetch: async () => { throw new Error("dry run fetched a file"); } },
    );
    assert.equal(preview.dryRun, true);
    assert.equal(preview.created, 1);
    assert.equal(preview.results[0]?.action, "create");
    assert.equal(preview.results[0]?.list, "Ready to be Archived");
    assert.equal(preview.results[0]?.archived, true);
    assert.equal(preview.results[0]?.attachments?.[0]?.action, "store");
    assert.equal(Number((await get<{ n: number }>("select count(*) as n from cards"))?.n), Number(beforeCards?.n));

    const live = await createWorkCard(
      {
        customerName: "Elena Vasquez",
        phone: "303-555-0174",
        workOrderNumber: "18440",
        invoiceNumber: "21088",
        pieceIndex: 1,
        pieceCount: 1,
        size: "16x20",
        artDescription: "",
        listName: "Matting",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );

    const merged = await importHistory({
      cards: [
        {
          trelloId: "trello-elena",
          title: "Changed Name W.O.18440 Inv.21088 (2/2) 20x24 720-555-0199",
          list: "Completed",
          closed: true,
          description: "Graphite study of a cottonwood.",
          email: "elena@example.com",
          labels: ["RUSH", "Vintage Gold"],
          checklists: [{ title: "Shop", items: [{ text: "Join frame", checked: true }] }],
          comments: [{ id: "comment-1", author: "Reed", body: "Called the client.", createdAt: "2024-03-04T12:00:00.000Z" }],
        },
      ],
    });
    assert.equal(merged.merged, 1);
    assert.equal(merged.created, 0);
    const liveRow = await get<Row>(
      `select cards.customer_name, cards.phone, cards.email, cards.art_description, cards.origin, cards.trello_id,
              cards.archived, lists.name as list_name
       from cards join lists on lists.id = cards.list_id where cards.id = ?`,
      [live.id],
    );
    assert.equal(liveRow?.customer_name, "Elena Vasquez");
    assert.equal(liveRow?.phone, "303-555-0174");
    assert.equal(liveRow?.list_name, "Matting");
    assert.equal(Number(liveRow?.archived), 0);
    assert.equal(liveRow?.origin, "live");
    assert.equal(liveRow?.art_description, "Graphite study of a cottonwood.");
    assert.equal(liveRow?.email, "elena@example.com");
    assert.equal(liveRow?.trello_id, "trello-elena");
    const notes = await all<Row>("select body from notes where card_id = ?", [live.id]);
    assert.deepEqual(notes.map((note) => note.body), ["Called the client."]);

    const again = await importHistory({
      cards: [
        {
          trelloId: "trello-elena",
          customerName: "Still Not Elena",
          workOrderNumber: "18440",
          description: "A different description that must not replace the live one.",
          comments: [{ id: "comment-1", author: "Reed", body: "Called the client.", createdAt: "2024-03-04T12:00:00.000Z" }],
          checklists: [{ title: "Shop", items: [{ text: "Join frame", checked: true }] }],
        },
      ],
    });
    assert.equal(again.merged, 1);
    const noteCount = await get<{ n: number }>("select count(*) as n from notes where card_id = ?", [live.id]);
    const checkCount = await get<{ n: number }>(
      "select count(*) as n from checklist_items where checklist_id in (select id from checklists where card_id = ?)",
      [live.id],
    );
    assert.equal(Number(noteCount?.n), 1);
    assert.equal(Number(checkCount?.n), 1);
    const still = await get<Row>("select customer_name, art_description from cards where id = ?", [live.id]);
    assert.equal(still?.customer_name, "Elena Vasquez");
    assert.equal(still?.art_description, "Graphite study of a cottonwood.");
    const vintage = await get<Row>("select name from labels where name = ?", ["Vintage Gold"]);
    assert.equal(vintage?.name, "Vintage Gold");

    const pdf = simplePdf("21099", ["historical order"]);
    const created = await importHistory(
      {
        cards: [
          {
            id: "trello-done",
            name: "Historical Client W.O.90001 Inv.#90001 (1/2) 8x10 720-555-0199",
            list: "Completed",
            closed: true,
            dateCreated: "2024-03-02T15:04:00.000Z",
            dateLastActivity: "2024-06-11T18:22:00.000Z",
            desc: "Archived watercolor.",
            labels: [{ name: "Completed" }],
            attachments: [{ filename: "90001.pdf", url: "https://files.example.com/90001.pdf", mimeType: "application/pdf" }],
          },
          {
            trelloId: "trello-unknown",
            title: "Old Column W.O.90002 Inv.90002 (1/1) 5x7 303-555-3333",
            list: "Reed Projects",
            createdAt: "2023-01-01T00:00:00.000Z",
          },
          {
            trelloId: "trello-jersey",
            title: "Redo Client W.O.90003 Inv.90003 (1/1) 11x14 303-555-4444",
            list: "Jersey Re-Do's",
          },
          {
            trelloId: "trello-upload",
            customerName: "Upload Client",
            workOrderNumber: "90004",
            invoiceNumber: "90004",
            list: "Matting",
            attachments: [{ fileField: "order", filename: "90004.pdf" }],
          },
        ],
      },
      {
        files: new Map([["order", { filename: "90004.pdf", mimeType: "application/pdf", bytes: pdf }]]),
        fetch: async () => new Response(new Uint8Array(pdf), { status: 200, headers: { "content-type": "application/pdf" } }),
      },
    );
    assert.equal(created.created, 4);
    const done = await get<Row>(
      `select cards.customer_name, cards.work_order_number, cards.invoice_number, cards.piece_index, cards.piece_count,
              cards.size, cards.phone, cards.created_at, cards.updated_at, cards.archived, cards.origin, lists.name as list_name
       from cards join lists on lists.id = cards.list_id where cards.trello_id = ?`,
      ["trello-done"],
    );
    assert.equal(done?.customer_name, "Historical Client");
    assert.equal(done?.work_order_number, "90001");
    assert.equal(done?.invoice_number, "90001");
    assert.equal(Number(done?.piece_index), 1);
    assert.equal(Number(done?.piece_count), 2);
    assert.equal(done?.size, "8x10");
    assert.equal(done?.phone, "720-555-0199");
    assert.equal(done?.created_at, "2024-03-02T15:04:00.000Z");
    assert.equal(done?.updated_at, "2024-06-11T18:22:00.000Z");
    assert.equal(Number(done?.archived), 1);
    assert.equal(done?.origin, "trello");
    assert.equal(done?.list_name, "Completed 🎊");
    const stored = await get<Row>("select storage_key, mime_type from attachments where filename = ?", ["90001.pdf"]);
    assert.equal(stored?.mime_type, "application/pdf");
    const bytes = await readUpload(String(stored?.storage_key));
    assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");

    const repeated = await importHistory(
      {
        cards: [
          {
            trelloId: "trello-done",
            title: "Historical Client W.O.90001 Inv.90001 (1/2) 8x10 720-555-0199",
            list: "Completed",
            closed: true,
            createdAt: "2024-03-02T15:04:00.000Z",
            attachments: [{ filename: "90001.pdf", contentBase64: pdf.toString("base64"), mimeType: "application/pdf" }],
          },
        ],
      },
    );
    assert.equal(repeated.updated, 1);
    assert.equal(repeated.created, 0);
    const fileCount = await get<{ n: number }>("select count(*) as n from attachments where filename = ?", ["90001.pdf"]);
    assert.equal(Number(fileCount?.n), 1);
    assert.equal(repeated.results[0]?.attachments?.[0]?.action, "replace");

    const unknown = await get<Row>(
      "select lists.name as list_name, cards.archived from cards join lists on lists.id = cards.list_id where cards.trello_id = ?",
      ["trello-unknown"],
    );
    assert.equal(unknown?.list_name, "Ready to be Archived");
    assert.equal(Number(unknown?.archived), 1);
    assert.equal(await get("select id from lists where name = ?", ["Reed Projects"]), undefined);
    const jersey = await get<Row>(
      "select lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.trello_id = ?",
      ["trello-jersey"],
    );
    assert.equal(jersey?.list_name, "Re-do's");
    const lists = await get<{ n: number }>("select count(*) as n from lists");
    assert.equal(Number(lists?.n), 19);
    const uploaded = await get<Row>("select mime_type from attachments where filename = ?", ["90004.pdf"]);
    assert.equal(uploaded?.mime_type, "application/pdf");

    await createWorkCard(
      {
        customerName: "Invoice A",
        workOrderNumber: "1000",
        invoiceNumber: "88001",
        pieceIndex: 1,
        pieceCount: 1,
        listName: "New Work Orders",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );
    await createWorkCard(
      {
        customerName: "Invoice B",
        workOrderNumber: "2000",
        invoiceNumber: "88001",
        pieceIndex: 1,
        pieceCount: 1,
        listName: "New Work Orders",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );
    await importHistory({
      cards: [
        {
          trelloId: "trello-share",
          title: "Invoice History W.O.500 Inv.88001 (3/3) 8x10 303-555-5555",
          list: "Completed",
          closed: true,
        },
      ],
    });
    await renumberSharedInvoices();
    const shared = await all<Row>(
      "select work_order_number, piece_index, piece_count, origin from cards where invoice_number = ? order by work_order_number",
      ["88001"],
    );
    const byOrder = new Map(shared.map((row) => [String(row.work_order_number), row]));
    assert.equal(Number(byOrder.get("1000")?.piece_index), 1);
    assert.equal(Number(byOrder.get("2000")?.piece_index), 2);
    assert.equal(Number(byOrder.get("500")?.piece_index), 3);
    assert.equal(byOrder.get("500")?.origin, "trello");

    const historicalId = String((await get<{ id: string }>("select id from cards where trello_id = ?", ["trello-jersey"]))?.id);
    const liveMatCard = await createWorkCard(
      {
        customerName: "Stock Live",
        workOrderNumber: "91000",
        invoiceNumber: "91000",
        listName: "New Work Orders",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 2, 'top_mat', 'C-100', 'Crescent', 'in_stock')",
      ["mat-live", liveMatCard.id],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 2, 'top_mat', 'C-100', 'Crescent', 'in_stock')",
      ["mat-history", historicalId],
    );
    await applyStockCheck({ matsInStock: [] });
    const liveMat = await get<Row>("select stock_status from material_lines where id = ?", ["mat-live"]);
    const oldMat = await get<Row>("select stock_status from material_lines where id = ?", ["mat-history"]);
    assert.equal(liveMat?.stock_status, "not_in_stock");
    assert.equal(oldMat?.stock_status, "in_stock");

    await run("update material_lines set stock_status = 'in_stock' where id = ?", ["mat-live"]);
    await run("update material_lines set stock_status = 'in_stock' where card_id = ? and kind = 'frame'", [liveMatCard.id]);
    await transaction(async (tx) => {
      await reconcileOrderPlacement(tx, liveMatCard.id, actor);
    });
    const moved = await get<Row>(
      "select lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.id = ?",
      [liveMatCard.id],
    );
    assert.equal(moved?.list_name, "Order(s) Placed");

    const parked = await importHistory({
      cards: [
        {
          trelloId: "trello-open",
          customerName: "Still Open",
          workOrderNumber: "91001",
          invoiceNumber: "91001",
          list: "New Work Orders",
        },
      ],
    });
    const openId = parked.results[0]?.cardId ?? "";
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 0, 'frame', 'LJ-1', 'Larson', 'in_stock')",
      ["frame-open", openId],
    );
    await run(
      "insert into material_lines (id, card_id, position, kind, item_code, vendor, stock_status) values (?, ?, 1, 'glazing', 'Glass', 'Larson', 'in_stock')",
      ["glass-open", openId],
    );
    await transaction(async (tx) => {
      await reconcileOrderPlacement(tx, openId, actor);
    });
    const stayed = await get<Row>(
      "select lists.name as list_name, cards.origin from cards join lists on lists.id = cards.list_id where cards.id = ?",
      [openId],
    );
    assert.equal(stayed?.list_name, "New Work Orders");
    assert.equal(stayed?.origin, "trello");

    await upsertOrder({
      workOrderNumber: "91001",
      customerName: "Live Claim",
      invoiceNumber: "91001",
      phone: "303-555-7777",
    });
    const claimed = await get<Row>("select customer_name, origin, list_id from cards where id = ?", [openId]);
    assert.equal(claimed?.customer_name, "Live Claim");
    assert.equal(claimed?.origin, "live");
    const claimedList = await get<Row>("select lists.name as list_name from cards join lists on lists.id = cards.list_id where cards.id = ?", [openId]);
    assert.equal(claimedList?.list_name, "New Work Orders");
    const afterClaim = await importHistory({
      cards: [
        {
          trelloId: "trello-open",
          customerName: "Should Not Stick",
          workOrderNumber: "91001",
          list: "Completed",
          description: "Only if the live description is blank.",
        },
      ],
    });
    assert.equal(afterClaim.merged, 1);
    const protectedCard = await get<Row>("select customer_name, origin from cards where id = ?", [openId]);
    assert.equal(protectedCard?.customer_name, "Live Claim");
    assert.equal(protectedCard?.origin, "live");
    const sameWorkOrder = await get<{ n: number }>("select count(*) as n from cards where work_order_number = ?", ["91001"]);
    assert.equal(Number(sameWorkOrder?.n), 1);

    const directory = await getClients();
    const historical = directory.clients.find((client) => client.name === "Historical Client");
    assert.ok(historical);
    assert.equal(historical?.phone, "720-555-0199");
    assert.equal(historical?.orders[0]?.workOrderNumber, "90001");
    assert.equal(historical?.orders[0]?.invoiceNumber, "90001");
    assert.equal(historical?.orders[0]?.description, "Archived watercolor.");
    assert.equal(historical?.orders[0]?.historical, true);
    assert.equal(historical?.orders[0]?.archived, true);
    const elena = directory.clients.find((client) => client.key === "elena vasquez");
    assert.ok(elena);
    assert.equal(elena?.orders.some((order) => order.workOrderNumber === "18440"), true);
  });
});
