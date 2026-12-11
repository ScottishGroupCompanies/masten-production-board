import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { before, describe, test } from "node:test";
import { COMPLETED_LIST_NAME } from "./board-lists";
import { formatSyncStamp } from "./format";
import { crossingDirection, lifesaverNote, planLifesaverSync, type OpenSyncEvent } from "./lifesaver-sync";

delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
delete process.env.CLOUDFLARE_D1_API_TOKEN;
delete process.env.DATABASE_AUTH_TOKEN;
delete process.env.TURSO_AUTH_TOKEN;
process.env.DATABASE_URL = "file:./data/lifesaver-sync-test.db";
process.env.ADMIN_EMAIL = "lifesaver-sync@masten.test";
process.env.ADMIN_PASSWORD = "lifesaver-sync-pass";
process.env.ADMIN_NAME = "Lifesaver Sync";
process.env.INTAKE_API_KEY = "test-intake-key";
process.env.BLOB_READ_WRITE_TOKEN = "";
delete process.env.R2_ACCOUNT_ID;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.R2_BUCKET_NAME;
delete process.env.R2_PUBLIC_URL;

const dbFile = path.join(process.cwd(), "data", "lifesaver-sync-test.db");
const actor = { name: "Avery Chen", userId: null as string | null };
const COMPLETED = COMPLETED_LIST_NAME;

describe("Lifesaver status sync", { concurrency: 1 }, () => {
  before(() => {
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}-wal`, { force: true });
    fs.rmSync(`${dbFile}-shm`, { force: true });
  });

  test("formats the card note and collapses flip-flops in the planner", () => {
    assert.equal(formatSyncStamp("2026-12-10T22:05:00.000Z"), "12/10 3:05 PM");
    assert.equal(
      lifesaverNote({ pending: false, pendingError: null, syncedDirection: "completed", syncedAt: "2026-12-10T22:05:00.000Z" }),
      "Lifesaver: Completed ✓ (synced 12/10 3:05 PM)",
    );
    assert.equal(lifesaverNote({ pending: true, pendingError: null, syncedDirection: null, syncedAt: null }), "Lifesaver: pending");
    assert.equal(
      lifesaverNote({ pending: true, pendingError: "Lifesaver timed out", syncedDirection: "completed", syncedAt: "2026-12-10T22:05:00.000Z" }),
      "Lifesaver: failed: Lifesaver timed out",
    );
    assert.equal(lifesaverNote({ pending: false, pendingError: null, syncedDirection: "reverted", syncedAt: "2026-12-10T22:05:00.000Z" }), null);
    assert.equal(crossingDirection("New Work Orders", "Verified Orders"), null);
    assert.equal(crossingDirection("Verified Orders", COMPLETED), "completed");
    assert.equal(crossingDirection("New Work Orders", COMPLETED), "completed");
    assert.equal(crossingDirection(COMPLETED, "New Work Orders"), "reverted");
    assert.deepEqual(
      planLifesaverSync({
        cardId: "card-1",
        workOrderNumber: "100",
        fromList: "New Work Orders",
        toList: "Verified Orders",
        pending: null,
        lastSyncedDirection: null,
      }),
      { kind: "none" },
    );
    const entered = planLifesaverSync({
      cardId: "card-1",
      workOrderNumber: "100",
      fromList: "New Work Orders",
      toList: COMPLETED,
      pending: null,
      lastSyncedDirection: null,
    });
    assert.equal(entered.kind, "upsert");
    if (entered.kind === "upsert") {
      assert.equal(entered.direction, "completed");
      assert.equal(entered.fromList, "Verified Orders");
      assert.equal(entered.toList, COMPLETED);
    }
    assert.deepEqual(
      planLifesaverSync({
        cardId: "card-1",
        workOrderNumber: "100",
        fromList: "Matting",
        toList: "Verified Orders",
        pending: { id: "evt-old", cardId: "card-1", direction: "reverted", fromList: COMPLETED, toList: "New Work Orders" },
        lastSyncedDirection: "completed",
      }),
      { kind: "none" },
    );

    const pending: OpenSyncEvent = { id: "evt-1", cardId: "card-1", direction: "completed", fromList: "Matting", toList: COMPLETED };
    assert.deepEqual(
      planLifesaverSync({
        cardId: "card-1",
        workOrderNumber: "100",
        fromList: COMPLETED,
        toList: "Matting",
        pending,
        lastSyncedDirection: null,
      }),
      { kind: "delete", id: "evt-1" },
    );
    assert.equal(
      planLifesaverSync({
        cardId: "card-1",
        workOrderNumber: "  ",
        fromList: "Matting",
        toList: COMPLETED,
        pending: null,
        lastSyncedDirection: null,
      }).kind,
      "none",
    );
    assert.deepEqual(
      planLifesaverSync({
        cardId: "card-1",
        workOrderNumber: "100",
        fromList: "Matting",
        toList: "Verify Mat Before Ordering",
        pending: { ...pending, direction: "reverted", fromList: COMPLETED, toList: "Matting" },
        lastSyncedDirection: "completed",
      }),
      {
        kind: "upsert",
        id: "evt-1",
        cardId: "card-1",
        direction: "reverted",
        fromList: COMPLETED,
        toList: "Verify Mat Before Ordering",
        resetError: true,
      },
    );
    assert.deepEqual(
      planLifesaverSync({
        cardId: "card-2",
        workOrderNumber: "100",
        fromList: COMPLETED,
        toList: "Matting",
        pending: { ...pending, cardId: "card-2" },
        lastSyncedDirection: null,
        stillCompletedCardId: "card-1",
      }),
      {
        kind: "upsert",
        id: "evt-1",
        cardId: "card-1",
        direction: "completed",
        fromList: "Matting",
        toList: COMPLETED,
        resetError: true,
      },
    );
  });

  test("queues, collapses, acknowledges, and skips history and cards without a work order", async () => {
    const { ensureDatabase } = await import("./seed");
    const { all, get, run } = await import("./db");
    const { createWorkCard, moveCard, saveOrder, updateWorkCard } = await import("./writes");
    const { importHistory } = await import("./history-import");
    const { deleteOrder } = await import("./intake");
    const { getBoard } = await import("./queries");
    const { acknowledgeLifesaverSync, listLifesaverSyncHistory, listPendingLifesaverSync } = await import("./lifesaver-sync");
    await ensureDatabase();

    const lists = await all<{ id: string; name: string }>("select id, name from lists");
    const listId = (name: string) => {
      const list = lists.find((item) => item.name === name);
      assert.ok(list, name);
      return list.id;
    };

    const plain = await createWorkCard(
      { customerName: "No Order", listName: COMPLETED, forceList: true },
      actor,
    );
    assert.equal((await listPendingLifesaverSync()).length, 0);

    const first = await createWorkCard(
      {
        customerName: "Lifesaver Test",
        workOrderNumber: "26522",
        invoiceNumber: "20242",
        pieceIndex: 1,
        pieceCount: 2,
        listName: "Matting",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );
    const second = await createWorkCard(
      {
        customerName: "Lifesaver Test",
        workOrderNumber: "26522",
        invoiceNumber: "20242",
        pieceIndex: 2,
        pieceCount: 2,
        listName: "Matting",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );

    await moveCard(first.id, COMPLETED, actor);
    await moveCard(second.id, COMPLETED, actor);
    let pending = await listPendingLifesaverSync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.cardId, second.id);
    assert.equal(pending[0]?.workOrderNumber, "26522");
    assert.equal(pending[0]?.invoiceNumber, "20242");
    assert.equal(pending[0]?.customerName, "Lifesaver Test");
    assert.equal(pending[0]?.direction, "completed");
    assert.equal(pending[0]?.toList, COMPLETED);
    assert.equal(pending[0]?.lastSyncedLifesaverStatus, null);

    await moveCard(second.id, "Matting", actor);
    pending = await listPendingLifesaverSync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.cardId, first.id);
    assert.equal(pending[0]?.direction, "completed");

    await moveCard(first.id, "Matting", actor);
    assert.equal((await listPendingLifesaverSync()).length, 0);

    await moveCard(second.id, COMPLETED, actor);
    pending = await listPendingLifesaverSync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.direction, "completed");
    const eventId = pending[0]?.id ?? "";

    const failed = await acknowledgeLifesaverSync([{ id: eventId, ok: false, error: "Lifesaver timed out" }]);
    assert.deepEqual(failed, [{ id: eventId, status: "pending", attempts: 1, error: "Lifesaver timed out" }]);
    const again = await acknowledgeLifesaverSync([{ id: eventId, ok: false, error: "Lifesaver timed out" }]);
    assert.equal(again[0]?.attempts, 2);
    let board = await getBoard();
    assert.equal(board.cards.find((card) => card.id === second.id)?.lifesaverNote, "Lifesaver: failed: Lifesaver timed out");

    const acked = await acknowledgeLifesaverSync([
      { id: eventId, ok: true, lifesaverStatusBefore: "In Production", lifesaverStatusAfter: "Completed" },
    ]);
    assert.deepEqual(acked, [{ id: eventId, status: "done", attempts: 2, error: null }]);
    const repeat = await acknowledgeLifesaverSync([
      { id: eventId, ok: false, error: "should not reopen" },
    ]);
    assert.deepEqual(repeat, [{ id: eventId, status: "done", attempts: 2, error: null }]);
    const missing = await acknowledgeLifesaverSync([{ id: "missing-event", ok: true }]);
    assert.deepEqual(missing, [{ id: "missing-event", status: "missing", attempts: null, error: null }]);

    board = await getBoard();
    const note = board.cards.find((card) => card.id === second.id)?.lifesaverNote ?? "";
    assert.match(note, /^Lifesaver: Completed ✓ \(synced \d{1,2}\/\d{1,2} \d{1,2}:\d{2} [AP]M\)$/);
    assert.equal(board.cards.find((card) => card.id === first.id)?.lifesaverNote, note);

    await moveCard(second.id, "Verify Mat Before Ordering", actor);
    pending = await listPendingLifesaverSync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.direction, "reverted");
    assert.equal(pending[0]?.toList, "Verify Mat Before Ordering");
    assert.equal(pending[0]?.lastSyncedLifesaverStatus, "In Production");
    await moveCard(second.id, "Matting", actor);
    pending = await listPendingLifesaverSync();
    assert.equal(pending[0]?.direction, "reverted");
    assert.equal(pending[0]?.toList, "Matting");
    assert.equal(pending[0]?.fromList, COMPLETED);

    await moveCard(second.id, COMPLETED, actor);
    assert.equal((await listPendingLifesaverSync()).length, 0);

    const other = await createWorkCard(
      {
        customerName: "Other Job",
        workOrderNumber: "26523",
        invoiceNumber: "20243",
        listName: "New Work Orders",
        forceList: true,
        ensureDefaults: true,
      },
      actor,
    );
    assert.equal(other.listName, "Verified Orders");
    const fresh = await createWorkCard(
      { customerName: "Fresh Intake", workOrderNumber: "26599", invoiceNumber: "20999", ensureDefaults: true },
      actor,
    );
    assert.equal(fresh.listName, "Verified Orders");
    await saveOrder([{ listId: listId(COMPLETED), cardIds: [other.id] }], actor);
    pending = await listPendingLifesaverSync();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.workOrderNumber, "26523");
    assert.equal(pending[0]?.direction, "completed");
    await run("update lifesaver_status_events set created_at = ? where id = ?", ["2026-12-10T18:00:00.000Z", pending[0]?.id]);

    await updateWorkCard(
      plain.id,
      { customerName: "No Order", workOrderNumber: "26524", forceList: true, listName: "Matting" },
      actor,
    );
    const numbered = plain.id;
    await updateWorkCard(numbered, { customerName: "No Order", workOrderNumber: "26524", forceList: true, listName: COMPLETED }, actor);
    pending = await listPendingLifesaverSync();
    assert.deepEqual(
      pending.map((event) => event.workOrderNumber),
      ["26523", "26524"],
    );
    assert.equal(pending[1]?.fromList, "Matting");
    assert.equal(pending[1]?.direction, "completed");

    const imported = await importHistory({
      cards: [
        {
          trelloId: "trello-sync-1",
          title: "Pat Stone W.O.90001 Inv.30001 (1/1) 8x10 303-555-0101",
          list: "Completed",
        },
      ],
    });
    assert.equal(imported.created, 1);
    assert.equal((await listPendingLifesaverSync()).some((event) => event.workOrderNumber === "90001"), false);
    await importHistory({
      cards: [
        {
          trelloId: "trello-sync-1",
          title: "Pat Stone W.O.90001 Inv.30001 (1/1) 8x10 303-555-0101",
          list: "Matting",
        },
      ],
    });
    assert.equal((await listPendingLifesaverSync()).some((event) => event.workOrderNumber === "90001"), false);
    const importedCard = await get<{ id: string; list_name: string }>(
      "select cards.id, lists.name as list_name from cards join lists on lists.id = cards.list_id where trello_id = ?",
      ["trello-sync-1"],
    );
    assert.equal(importedCard?.list_name, "Matting");
    await moveCard(importedCard?.id ?? "", COMPLETED, actor);
    assert.equal((await listPendingLifesaverSync()).some((event) => event.workOrderNumber === "90001"), true);

    const history = await listLifesaverSyncHistory("26522");
    assert.equal(history.workOrderNumber, "26522");
    assert.equal(history.events[0]?.status, "done");
    assert.equal(history.events[0]?.lifesaverStatusBefore, "In Production");
    assert.equal(history.events[0]?.lifesaverStatusAfter, "Completed");
    assert.equal(history.events.at(-1)?.status, "done");

    await deleteOrder("26523");
    assert.equal((await listPendingLifesaverSync()).some((event) => event.workOrderNumber === "26523"), false);

    const { GET: pendingRoute } = await import("../app/api/intake/status-sync/pending/route");
    const { POST: ackRoute } = await import("../app/api/intake/status-sync/ack/route");
    const { GET: historyRoute } = await import("../app/api/intake/status-sync/history/route");
    const denied = await pendingRoute(new Request("http://127.0.0.1:4471/api/intake/status-sync/pending"));
    assert.equal(denied.status, 401);
    const listed = await pendingRoute(
      new Request("http://127.0.0.1:4471/api/intake/status-sync/pending", {
        headers: { "x-api-key": "test-intake-key" },
      }),
    );
    assert.equal(listed.status, 200);
    const listedBody = (await listed.json()) as { events: { id: string; workOrderNumber: string }[] };
    const target = listedBody.events.find((event) => event.workOrderNumber === "26524");
    assert.ok(target);
    const ackedResponse = await ackRoute(
      new Request("http://127.0.0.1:4471/api/intake/status-sync/ack", {
        method: "POST",
        headers: { authorization: "Bearer test-intake-key", "content-type": "application/json" },
        body: JSON.stringify({
          results: [{ id: target.id, ok: true, lifesaverStatusBefore: "Open", lifesaverStatusAfter: "Completed" }],
        }),
      }),
    );
    assert.equal(ackedResponse.status, 200);
    const ackedBody = (await ackedResponse.json()) as { results: { status: string }[] };
    assert.equal(ackedBody.results[0]?.status, "done");
    const audited = await historyRoute(
      new Request("http://127.0.0.1:4471/api/intake/status-sync/history?wo=26524", {
        headers: { authorization: "Bearer test-intake-key" },
      }),
    );
    const auditedBody = (await audited.json()) as { workOrderNumber: string; events: { status: string; lifesaverStatusAfter: string | null }[] };
    assert.equal(auditedBody.workOrderNumber, "26524");
    assert.equal(auditedBody.events.at(-1)?.status, "done");
    assert.equal(auditedBody.events.at(-1)?.lifesaverStatusAfter, "Completed");
    const badHistory = await historyRoute(
      new Request("http://127.0.0.1:4471/api/intake/status-sync/history", {
        headers: { authorization: "Bearer test-intake-key" },
      }),
    );
    assert.equal(badHistory.status, 400);
  });
});
