import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { placementDecision } from "./order-placement";

describe("verified orders placement", () => {
  test("moves when every line is ordered, backordered, or otherwise covered", () => {
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "ordered" },
          { kind: "top_mat", stockStatus: "in_stock" },
          { kind: "glazing", stockStatus: "in_stock" },
        ],
      }),
      "place",
    );
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "in_stock" },
          { kind: "top_mat", stockStatus: "here" },
          { kind: "backing", stockStatus: "in_stock" },
        ],
      }),
      "place",
    );
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "in_stock" },
          { kind: "top_mat", stockStatus: "needs_human_check" },
        ],
      }),
      "stay",
    );
  });

  test("counts pulled, here, customer, and joined statuses as covered", () => {
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "ordered" },
          { kind: "top_mat", stockStatus: "in_stock", pulled: true },
          { kind: "fillet", stockStatus: "here_customer" },
          { kind: "second_mat", stockStatus: "joined" },
        ],
      }),
      "place",
    );
  });

  test("waits while a linked manual line is still to order, and stays off other lists", () => {
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "ordered" },
          { kind: "top_mat", stockStatus: "not_in_stock" },
        ],
      }),
      "stay",
    );
    assert.equal(
      placementDecision({
        listName: "Order(s) Placed",
        autoOrderPlaced: false,
        lines: [{ kind: "frame", stockStatus: "ordered" }],
      }),
      "stay",
    );
    assert.equal(
      placementDecision({
        listName: "Chop and Join",
        autoOrderPlaced: false,
        lines: [{ kind: "frame", stockStatus: "ordered" }],
      }),
      "stay",
    );
  });
});
