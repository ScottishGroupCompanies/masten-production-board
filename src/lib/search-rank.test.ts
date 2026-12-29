import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cardMatchesQuery } from "./board-search";
import type { BoardCard } from "./board-types";
import { sortColumnCards, type SortableCard } from "./column-sort";
import { isExactWorkOrderMatch, rankWorkOrderMatches, workOrderNeedle } from "./search-rank";

function card(overrides: Partial<BoardCard> & Pick<BoardCard, "id">): BoardCard & SortableCard {
  return {
    listId: "matting",
    position: 0,
    archived: false,
    title: "",
    customerName: overrides.id,
    phone: "",
    phoneCell: "",
    phoneHome: "",
    phoneWork: "",
    workOrderNumber: null,
    invoiceNumber: null,
    pieceIndex: 1,
    pieceCount: 1,
    size: "",
    dueDate: null,
    startDate: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    email: "",
    overdue: false,
    labels: [],
    assignees: [],
    materials: [],
    coverAttachmentId: null,
    hasPdf: false,
    historical: false,
    lifesaverNote: null,
    wentThroughRedo: false,
    qualityExcluded: false,
    ...overrides,
  };
}

function ids(cards: { id: string }[]): string[] {
  return cards.map((item) => item.id);
}

describe("work order search prefixes", () => {
  const queries = ["51021", "  51021  ", "WO51021", "wo 51021", "Wo 51021", "W.O.51021", "W.O. 51021", "w.o.51021", "#51021", "# 51021", "WO #51021", "w.o. # 51021"];

  test("a leading WO, W.O., or # is the same number", () => {
    for (const query of queries) {
      assert.equal(workOrderNeedle(query), "51021", query);
      assert.equal(isExactWorkOrderMatch("51021", query), true, query);
      assert.equal(isExactWorkOrderMatch("  51021  ", query), true, query);
    }
    assert.equal(workOrderNeedle("WO"), "");
    assert.equal(workOrderNeedle("W.O."), "");
    assert.equal(workOrderNeedle("#"), "");
    assert.equal(workOrderNeedle("Wolf"), "");
    assert.equal(workOrderNeedle("WO C9810"), "");
    assert.equal(isExactWorkOrderMatch("51021", "Wolf"), false);
    assert.equal(isExactWorkOrderMatch(null, "51021"), false);
    assert.equal(isExactWorkOrderMatch("51021", "   "), false);
  });
});

describe("rankWorkOrderMatches", () => {
  const linked = card({
    id: "linked",
    customerName: "Amy",
    workOrderNumber: "18440",
    invoiceNumber: "21088",
    title: "Amy W.O. 18440 Inv.# 21088",
    position: 0,
    dueDate: "2026-12-01",
    createdAt: "2026-03-01T00:00:00.000Z",
  });
  const other = card({
    id: "other",
    customerName: "Ben",
    workOrderNumber: "30000",
    invoiceNumber: "21088",
    title: "Ben W.O. 30000 Inv.# 21088",
    position: 10,
    dueDate: "2026-12-05",
    createdAt: "2026-04-01T00:00:00.000Z",
  });
  const prefixLate = card({
    id: "prefix-late",
    customerName: "Mia",
    workOrderNumber: "210880",
    invoiceNumber: "30001",
    title: "Mia W.O. 210880 Inv.# 30001",
    position: 20,
    dueDate: "2026-12-20",
    createdAt: "2026-05-01T00:00:00.000Z",
  });
  const prefixEarly = card({
    id: "prefix-early",
    customerName: "Zoe",
    workOrderNumber: "210881",
    invoiceNumber: "30002",
    title: "Zoe W.O. 210881 Inv.# 30002",
    position: 30,
    dueDate: "2026-12-10",
    createdAt: "2026-02-01T00:00:00.000Z",
  });
  const exact = card({
    id: "exact",
    customerName: "Nina",
    workOrderNumber: "21088",
    invoiceNumber: "21088",
    title: "Nina W.O. 21088 Inv.# 21088",
    position: 40,
    dueDate: "2026-12-28",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const sameInvoice = [linked, other, prefixLate, prefixEarly, exact];

  test("an exact work order ranks ahead of another work order on the same invoice", () => {
    for (const query of ["21088", "WO 21088", "w.o.21088", "#21088"]) {
      const matches = sameInvoice.filter((item) => cardMatchesQuery(item, query));
      assert.deepEqual(ids(matches), ["linked", "other", "prefix-late", "prefix-early", "exact"], query);
      assert.deepEqual(ids(rankWorkOrderMatches(matches, query)), ["exact", "prefix-late", "prefix-early", "linked", "other"], query);
    }
  });

  test("a numeric partial puts work orders that start with it ahead of other matches", () => {
    const partial = card({
      id: "partial",
      workOrderNumber: "1844",
      invoiceNumber: "1",
      title: "Partial W.O. 1844",
      position: 50,
    });
    const longer = card({
      id: "longer",
      workOrderNumber: "18440",
      invoiceNumber: "1",
      title: "Longer W.O. 18440",
      position: 0,
    });
    const invoiceOnly = card({
      id: "invoice",
      workOrderNumber: "99999",
      invoiceNumber: "1844",
      title: "Invoice Inv.# 1844",
      position: 5,
    });
    const matches = [invoiceOnly, longer, partial].filter((item) => cardMatchesQuery(item, "1844"));
    assert.deepEqual(ids(matches), ["invoice", "longer", "partial"]);
    assert.deepEqual(ids(rankWorkOrderMatches(matches, "WO1844")), ["partial", "longer", "invoice"]);
  });

  test("a query that matches no work order leaves the current order alone", () => {
    const input = [exact, linked, other];
    assert.deepEqual(ids(rankWorkOrderMatches(input, "nope")), ["exact", "linked", "other"]);
    assert.deepEqual(ids(rankWorkOrderMatches(input, "WO")), ["exact", "linked", "other"]);
    assert.deepEqual(ids(rankWorkOrderMatches(input, "   ")), ["exact", "linked", "other"]);
    assert.deepEqual(ids(rankWorkOrderMatches(input, "#")), ["exact", "linked", "other"]);
    assert.deepEqual(rankWorkOrderMatches([], "21088"), []);
    const ranked = rankWorkOrderMatches(input, "555");
    assert.deepEqual(ids(ranked), ["exact", "linked", "other"]);
    assert.notEqual(ranked, input);
  });

  test("pieces of one work order keep their relative order", () => {
    const second = card({ id: "piece-2", workOrderNumber: "21088", invoiceNumber: "21088", position: 2 });
    const first = card({ id: "piece-1", workOrderNumber: "21088", invoiceNumber: "21088", position: 1 });
    assert.deepEqual(ids(rankWorkOrderMatches([second, linked, first], "21088")), ["piece-2", "piece-1", "linked"]);
  });

  test("an active column sort still yields to an exact work-order match", () => {
    const byDue = sortColumnCards(sameInvoice, "due-asc");
    assert.deepEqual(ids(byDue), ["linked", "other", "prefix-early", "prefix-late", "exact"]);
    assert.deepEqual(ids(rankWorkOrderMatches(byDue, "")), ["linked", "other", "prefix-early", "prefix-late", "exact"]);
    assert.deepEqual(ids(rankWorkOrderMatches(byDue, "W.O. 21088")), ["exact", "prefix-early", "prefix-late", "linked", "other"]);

    const byName = sortColumnCards(sameInvoice, "name-asc");
    assert.deepEqual(ids(byName), ["linked", "other", "prefix-late", "exact", "prefix-early"]);
    assert.deepEqual(ids(rankWorkOrderMatches(byName, "#21088")), ["exact", "prefix-late", "prefix-early", "linked", "other"]);

    assert.equal(exact.position, 40);
    assert.equal(linked.position, 0);
    assert.deepEqual(ids(sameInvoice), ["linked", "other", "prefix-late", "prefix-early", "exact"]);
    assert.notEqual(byDue, sameInvoice);
  });
});
