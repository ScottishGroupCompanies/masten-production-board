import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseTrelloTitle } from "./trello-title";
import { mapImportedList } from "./trello-lists";

const lists = [
  { id: "new", name: "Verified Orders" },
  { id: "redo", name: "Re-do's" },
  { id: "mat", name: "Matting" },
  { id: "done", name: "Completed 🎊" },
  { id: "arch", name: "Ready to be Archived" },
];

describe("Trello title", () => {
  test("parses customer, work order, invoice, piece, size, and phone", () => {
    const parsed = parseTrelloTitle("Elena Vasquez W.O.18440 Inv.21088 (1/2) 16x20 303-555-0148");
    assert.deepEqual(parsed, {
      customerName: "Elena Vasquez",
      workOrderNumber: "18440",
      invoiceNumber: "21088",
      pieceIndex: 1,
      pieceCount: 2,
      size: "16x20",
      phone: "303-555-0148",
    });
  });

  test("accepts Inv.#, piece of, spaced size, and a dotted phone", () => {
    const parsed = parseTrelloTitle("Maya Ellison W.O.#51002 Invoice 20402 (2 of 3) 11 x 14 720.555.0199");
    assert.equal(parsed?.customerName, "Maya Ellison");
    assert.equal(parsed?.workOrderNumber, "51002");
    assert.equal(parsed?.invoiceNumber, "20402");
    assert.equal(parsed?.pieceIndex, 2);
    assert.equal(parsed?.pieceCount, 3);
    assert.equal(parsed?.size, "11x14");
    assert.equal(parsed?.phone, "720.555.0199");
  });

  test("keeps a fractional size and a parenthesized phone", () => {
    const parsed = parseTrelloTitle("O'Brien & Sons W.O. 100 Inv.# 200 (1/1) 16.5x20.25 (303) 555-0100");
    assert.equal(parsed?.customerName, "O'Brien & Sons");
    assert.equal(parsed?.size, "16.5x20.25");
    assert.equal(parsed?.phone, "(303) 555-0100");
  });

  test("returns null when the title has no work order", () => {
    assert.equal(parseTrelloTitle("Elena Vasquez"), null);
  });
});

describe("Trello list mapping", () => {
  test("matches a current column and the completed emoji", () => {
    assert.equal(mapImportedList("Matting", lists, false).listName, "Matting");
    assert.equal(mapImportedList("matting", lists, true).archived, true);
    const completed = mapImportedList("Completed", lists, false);
    assert.equal(completed.listId, "done");
    assert.equal(completed.archived, false);
    assert.equal(completed.unmatched, false);
  });

  test("renames Jersey lists onto Re-do's", () => {
    assert.equal(mapImportedList("Jersey Re-Do's", lists, false).listName, "Re-do's");
    assert.equal(mapImportedList("Jersey Reduce", lists, false).listId, "redo");
  });

  test("maps Trello New Work Orders onto Verified Orders", () => {
    const mapped = mapImportedList("New Work Orders", lists, false);
    assert.equal(mapped.listId, "new");
    assert.equal(mapped.listName, "Verified Orders");
    assert.equal(mapped.archived, false);
    assert.equal(mapped.unmatched, false);
    assert.equal(mapImportedList("new work orders", lists, true).listId, "new");
    assert.equal(mapImportedList("Verified Orders", lists, false).listName, "Verified Orders");
    assert.equal(lists.length, 5);
  });

  test("parks retired and unknown lists in the archive without a new column", () => {
    for (const name of ["Reed Projects", "Measure Stack", "Text Messages", "Past Due - PRIORITY", "Vintage Jobs", ""]) {
      const mapped = mapImportedList(name, lists, false);
      assert.equal(mapped.listId, "arch", name);
      assert.equal(mapped.archived, true, name);
      assert.equal(mapped.unmatched, true, name);
    }
    assert.equal(lists.length, 5);
  });
});
