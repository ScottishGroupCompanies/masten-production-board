import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { looksLikeMetalFrame, metalHereLabel } from "./metal-frame";
import { mayBeStackedFrame } from "./stacked-frame";
import { shopMoveTarget } from "./shop-move";

const ready = [
  { kind: "top_mat", stockStatus: "here" },
  { kind: "glazing", stockStatus: "in_stock" },
  { kind: "backing", stockStatus: "here" },
];

describe("metal frames and stacked warnings", () => {
  test("detects Nielsen LN codes, metal words, and respects the override", () => {
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "LN65429", vendor: "Larson", description: "EBONY NIELSEN 21" }), true);
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "LJ-8801", vendor: "Larson" }), false);
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "M1", vendor: "Nielsen" }), true);
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "LN65429", metalOverride: 0 }), false);
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "LJ-8801", metalOverride: 1 }), true);
    assert.equal(looksLikeMetalFrame({ kind: "frame", itemCode: "LN65429", description: "EBONY NIELSEN 21", metalOverride: null }), true);
    assert.equal(looksLikeMetalFrame({ kind: "top_mat", itemCode: "LN65429" }), false);
    assert.equal(metalHereLabel("here", true), "Here (metal, pre-joined)");
  });

  test("treats a metal frame marked Here as joined", () => {
    assert.equal(
      shopMoveTarget("Order(s) Placed", [
        { kind: "frame", stockStatus: "here", itemCode: "LN65429", vendor: "Larson", description: "EBONY NIELSEN 21" },
        ...ready,
      ]),
      "Matting",
    );
    assert.equal(
      shopMoveTarget("Order(s) Placed", [
        { kind: "frame", stockStatus: "here", itemCode: "LN65429" },
        { kind: "glazing", stockStatus: "here" },
        { kind: "backing", stockStatus: "in_stock" },
      ]),
      "Close",
    );
    assert.equal(
      shopMoveTarget("Order(s) Placed", [{ kind: "frame", stockStatus: "here", itemCode: "LJ-8801" }, ...ready]),
      null,
    );
  });

  test("warns for two frames or a frame plus a fillet", () => {
    assert.equal(mayBeStackedFrame([{ kind: "frame" }, { kind: "frame" }]), true);
    assert.equal(mayBeStackedFrame([{ kind: "frame" }, { kind: "fillet" }]), true);
    assert.equal(mayBeStackedFrame([{ kind: "frame" }, { kind: "top_mat" }]), false);
  });
});
