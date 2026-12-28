import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CardError } from "./board-types";
import { manualOrderSize, normalizeManualOrder, parseManualOrderKind } from "./manual-orders";

describe("manual To Order lines", () => {
  test("accepts frame, mat, fillet, and other", () => {
    assert.equal(parseManualOrderKind("mat"), "top_mat");
    assert.equal(parseManualOrderKind("Frame"), "frame");
    assert.equal(parseManualOrderKind("fillet"), "fillet");
    assert.equal(parseManualOrderKind("other"), "other");
    assert.equal(parseManualOrderKind("glazing"), null);
  });

  test("requires a code and keeps optional size, qty, work order, and note", () => {
    assert.throws(() => normalizeManualOrder({ kind: "top_mat", itemCode: "  " }), CardError);
    assert.deepEqual(
      normalizeManualOrder({
        kind: "mat",
        itemCode: " C9601 ",
        sizeText: "32x40",
        quantity: "2",
        workOrderNumber: "26613",
        note: "mis-cut reorder",
      }),
      {
        kind: "top_mat",
        itemCode: "C9601",
        vendor: "",
        sizeText: "32x40",
        quantity: "2",
        workOrderNumber: "26613",
        customerName: "",
        note: "mis-cut reorder",
      },
    );
    assert.equal(manualOrderSize("32x40", "2"), "32x40 · qty 2");
  });
});
