import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { shopMoveTarget } from "./shop-move";

const readyMats = [
  { kind: "top_mat", stockStatus: "here" },
  { kind: "glazing", stockStatus: "in_stock" },
  { kind: "backing", stockStatus: "here" },
];

describe("shop move rules", () => {
  test("moves a chop-and-join frame to Chop and Join", () => {
    assert.equal(
      shopMoveTarget("Order(s) Placed", [{ kind: "frame", stockStatus: "here_needs_join" }, ...readyMats]),
      "Chop and Join",
    );
  });

  test("moves a joined frame with a mat to Matting, and without a mat to Close", () => {
    assert.equal(
      shopMoveTarget("Chop and Join", [{ kind: "frame", stockStatus: "here_joined" }, ...readyMats]),
      "Matting",
    );
    assert.equal(
      shopMoveTarget("Order(s) Placed", [
        { kind: "frame", stockStatus: "joined" },
        { kind: "glazing", stockStatus: "here" },
        { kind: "backing", stockStatus: "in_stock" },
      ]),
      "Close",
    );
  });

  test("does not move backward, past the target, or off the in-progress lists", () => {
    assert.equal(shopMoveTarget("Matting", [{ kind: "frame", stockStatus: "here_needs_join" }, ...readyMats]), null);
    assert.equal(shopMoveTarget("Close", [{ kind: "frame", stockStatus: "joined" }, ...readyMats]), null);
    assert.equal(shopMoveTarget("Verified Orders", [{ kind: "frame", stockStatus: "joined" }, ...readyMats]), null);
    assert.equal(shopMoveTarget("Completed 🎊", [{ kind: "frame", stockStatus: "joined" }]), null);
  });

  test("waits while a required line is still ordered, and ignores a fillet that is not ordered", () => {
    assert.equal(
      shopMoveTarget("Order(s) Placed", [
        { kind: "frame", stockStatus: "joined" },
        { kind: "top_mat", stockStatus: "ordered" },
        { kind: "glazing", stockStatus: "here" },
      ]),
      null,
    );
    assert.equal(
      shopMoveTarget("Order(s) Placed", [
        { kind: "frame", stockStatus: "joined" },
        { kind: "fillet", stockStatus: "not_in_stock" },
        { kind: "glazing", stockStatus: "here" },
      ]),
      "Close",
    );
  });

  test("does not move a card with no frame", () => {
    assert.equal(shopMoveTarget("Order(s) Placed", readyMats), null);
  });
});
