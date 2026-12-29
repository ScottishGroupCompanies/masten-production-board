import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cardTitle } from "./format";
import {
  compareWorkOrders,
  invoiceWorkOrderSlots,
  matchWorkOrderPiece,
  pieceForDisplay,
  planInvoiceNumbering,
} from "./invoice-numbering";

describe("invoice work-order numbering", () => {
  test("orders numeric work orders so 999 comes before 1000", () => {
    const slots = invoiceWorkOrderSlots(["1000", "26523", "999"]);
    assert.deepEqual(slots.get("999"), { index: 1, count: 3 });
    assert.deepEqual(slots.get("1000"), { index: 2, count: 3 });
    assert.deepEqual(slots.get("26523"), { index: 3, count: 3 });
    assert.ok(compareWorkOrders("999", "1000") < 0);
  });

  test("assigns piece index and count from distinct work orders on the invoice", () => {
    const first = planInvoiceNumbering([
      { id: "a", workOrderNumber: "51021", pieceIndex: 4, pieceCount: 9 },
    ]);
    assert.deepEqual(first, [{ id: "a", pieceIndex: 1, pieceCount: 1 }]);

    const shared = planInvoiceNumbering([
      { id: "a", workOrderNumber: "51021", pieceIndex: 1, pieceCount: 1 },
      { id: "b", workOrderNumber: "51008", pieceIndex: 1, pieceCount: 1 },
      { id: "c", workOrderNumber: "51030", pieceIndex: 1, pieceCount: 1 },
    ]);
    assert.deepEqual(shared, [
      { id: "a", pieceIndex: 2, pieceCount: 3 },
      { id: "b", pieceIndex: 1, pieceCount: 3 },
      { id: "c", pieceIndex: 3, pieceCount: 3 },
    ]);
  });

  test("renumbers every card when a new work order joins the invoice", () => {
    const before = planInvoiceNumbering([
      { id: "low", workOrderNumber: "100", pieceIndex: 1, pieceCount: 1 },
      { id: "high", workOrderNumber: "300", pieceIndex: 2, pieceCount: 2 },
    ]);
    assert.deepEqual(before, [{ id: "low", pieceIndex: 1, pieceCount: 2 }]);

    const after = planInvoiceNumbering([
      { id: "low", workOrderNumber: "100", pieceIndex: 1, pieceCount: 2 },
      { id: "mid", workOrderNumber: "200", pieceIndex: 1, pieceCount: 1 },
      { id: "high", workOrderNumber: "300", pieceIndex: 2, pieceCount: 2 },
    ]);
    assert.deepEqual(after, [
      { id: "low", pieceIndex: 1, pieceCount: 3 },
      { id: "mid", pieceIndex: 2, pieceCount: 3 },
      { id: "high", pieceIndex: 3, pieceCount: 3 },
    ]);
    assert.deepEqual(planInvoiceNumbering([
      { id: "low", workOrderNumber: "100", pieceIndex: 1, pieceCount: 3 },
      { id: "mid", workOrderNumber: "200", pieceIndex: 2, pieceCount: 3 },
      { id: "high", workOrderNumber: "300", pieceIndex: 3, pieceCount: 3 },
    ]), []);
  });

  test("keeps several cards on one work order distinct, and still shows the invoice place", () => {
    const updates = planInvoiceNumbering([
      { id: "p1", workOrderNumber: "51021", pieceIndex: 1, pieceCount: 3 },
      { id: "p2", workOrderNumber: "51021", pieceIndex: 2, pieceCount: 3 },
      { id: "p3", workOrderNumber: "51021", pieceIndex: 3, pieceCount: 3 },
      { id: "other", workOrderNumber: "51008", pieceIndex: 1, pieceCount: 1 },
    ]);
    assert.deepEqual(updates, [
      { id: "p1", pieceIndex: 1, pieceCount: 2 },
      { id: "p2", pieceIndex: 2, pieceCount: 2 },
      { id: "p3", pieceIndex: 3, pieceCount: 2 },
      { id: "other", pieceIndex: 1, pieceCount: 2 },
    ]);
    const orders = ["51021", "51021", "51021", "51008"];
    assert.deepEqual(
      pieceForDisplay({ workOrderNumber: "51021", pieceIndex: 3, pieceCount: 3 }, orders),
      { pieceIndex: 2, pieceCount: 2 },
    );
    assert.equal(
      cardTitle({
        customerName: "Elena Vasquez",
        workOrderNumber: "51021",
        invoiceNumber: "20418",
        pieceIndex: 2,
        pieceCount: 2,
        size: "18 x 24",
        phone: "303-555-0174",
      }),
      "Elena Vasquez W.O. 51021 Inv.# 20418 (2/2) 18 x 24 303-555-0174",
    );
  });

  test("a single existing card takes a new piece index instead of a second card", () => {
    const only = [{ id: "card", piece_index: 2 }];
    assert.equal(matchWorkOrderPiece(only, 1, 1)?.id, "card");
    assert.equal(matchWorkOrderPiece(only, 2, 1)?.id, "card");
    const pieces = [{ id: "a", piece_index: 1 }, { id: "b", piece_index: 2 }];
    assert.equal(matchWorkOrderPiece(pieces, 2, 1)?.id, "b");
    assert.equal(matchWorkOrderPiece(pieces, 3, 1), undefined);
    assert.equal(matchWorkOrderPiece(only, 2, 2)?.id, "card");
    assert.equal(matchWorkOrderPiece(only, 1, 2), undefined);
  });
});
