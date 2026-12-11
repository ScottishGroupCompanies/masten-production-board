import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LISTS } from "@/data/board-schema";
import { CardError } from "./board-types";
import { matchListName, orderListWhere, parseOrderListQuery } from "./order-list";

describe("order list filters", () => {
  test("reads list and active without treating an omitted filter as false", () => {
    assert.deepEqual(parseOrderListQuery(new URLSearchParams("list= Matting &active= YES ")), {
      list: "Matting",
      active: true,
    });
    assert.deepEqual(parseOrderListQuery(new URLSearchParams("active=0")), { list: null, active: false });
    assert.deepEqual(parseOrderListQuery(new URLSearchParams("active=no")), { list: null, active: false });
    assert.deepEqual(parseOrderListQuery(new URLSearchParams("list=")), { list: null, active: null });
    assert.deepEqual(parseOrderListQuery(new URLSearchParams()), { list: null, active: null });
    assert.throws(() => parseOrderListQuery(new URLSearchParams("active=maybe")), CardError);
  });

  test("matches the live list names loosely and refuses an ambiguous key", () => {
    assert.equal(matchListName(LISTS, "matting")?.name, "Matting");
    assert.equal(matchListName(LISTS, "COMPLETED")?.name, "Completed 🎊");
    assert.equal(matchListName(LISTS, "ready to be archived")?.name, "Ready to be Archived");
    assert.equal(matchListName(LISTS, "Order(s) Placed")?.name, "Order(s) Placed");
    assert.equal(matchListName(LISTS, "Verified Orders")?.name, "Verified Orders");
    assert.equal(matchListName(LISTS, "New Work Orders")?.name, "Verified Orders");
    assert.equal(matchListName(LISTS, "new work orders")?.name, "Verified Orders");
    assert.equal(matchListName(LISTS, "not a column"), null);
    assert.equal(matchListName([{ name: "A B" }, { name: "A-B" }], "A/B"), null);
  });

  test("active SQL keeps names out of the statement and treats inactive as not an open production card", () => {
    const open = orderListWhere({ listId: null, active: true });
    assert.equal(open.clause, "where cards.archived = 0 and lists.kind = 'production'");
    assert.deepEqual(open.params, []);

    const closed = orderListWhere({ listId: null, active: false });
    assert.equal(closed.clause, "where (cards.archived = 1 or lists.kind != 'production')");
    assert.deepEqual(closed.params, []);

    const listed = orderListWhere({ listId: "list-matting", active: true });
    assert.equal(listed.clause.includes("Matting"), false);
    assert.match(listed.clause, /lists\.id = \?/);
    assert.deepEqual(listed.params, ["list-matting"]);

    const everything = orderListWhere({ listId: null, active: null });
    assert.equal(everything.clause, "");
    assert.deepEqual(everything.params, []);
  });
});
