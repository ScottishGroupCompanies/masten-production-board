import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DONE_LIST_NAMES, LISTS, UTILITY_LIST_NAMES } from "@/data/board-schema";
import { isActiveWorkOrder } from "./board-lists";
import { CardError } from "./board-types";
import { activeWorkOrderRule, matBaseCode, matsInUse, parseMatCodeQuery, sameMatCode, type MatUseRow } from "./mat-in-use";

function row(overrides: Partial<MatUseRow> & Pick<MatUseRow, "cardId" | "itemCode">): MatUseRow {
  return {
    kind: "top_mat",
    stockStatus: "in_stock",
    customerName: "Helen Park",
    workOrderNumber: "26530",
    invoiceNumber: "20250",
    pieceIndex: 1,
    pieceCount: 1,
    finishedSize: "16x20",
    listName: "Matting",
    listKind: "production",
    archived: false,
    ...overrides,
  };
}

describe("active work orders", () => {
  test("done lists are Completed and Ready to be Archived, and only production cards stay active", () => {
    assert.deepEqual(
      LISTS.filter((list) => list.kind === "done").map((list) => list.name),
      [...DONE_LIST_NAMES],
    );
    assert.deepEqual(
      LISTS.filter((list) => list.kind === "utility").map((list) => list.name),
      ["Master Customer List", "Sales Leads", "Templates"],
    );
    for (const name of UTILITY_LIST_NAMES) {
      const live = LISTS.find((list) => list.name === name);
      if (live) assert.equal(live.kind, "utility");
    }
    for (const list of LISTS) {
      assert.equal(isActiveWorkOrder(list.kind, false), list.kind === "production");
      assert.equal(isActiveWorkOrder(list.kind, true), false);
    }
    assert.equal(LISTS[0]?.name, "Verified Orders");
    assert.equal(LISTS[1]?.name, "Order(s) Placed");
    assert.equal(LISTS.some((list) => list.name === "On Order Sheet"), false);
    assert.equal(LISTS.some((list) => list.name === "Verify Mat Before Ordering"), false);
    assert.equal(LISTS.some((list) => list.name === "On Spreadsheet"), false);
    assert.deepEqual(activeWorkOrderRule().doneLists, [...DONE_LIST_NAMES]);
    assert.match(activeWorkOrderRule().summary, /Completed 🎊/);
    assert.match(activeWorkOrderRule().summary, /Ready to be Archived/);
    assert.match(activeWorkOrderRule().summary, /archived/);
  });
});

describe("mat code matching", () => {
  test("trims, ignores case and hyphens, and folds one trailing D", () => {
    assert.equal(matBaseCode("  c-9631d "), "C9631");
    assert.equal(matBaseCode("C9631"), "C9631");
    assert.equal(sameMatCode("C9631", "C9631D"), true);
    assert.equal(sameMatCode("c 9631", "C-9631"), true);
    assert.equal(sameMatCode("B8471", "b-8471"), true);
    assert.equal(sameMatCode("C9631", "C9631DD"), false);
    assert.equal(sameMatCode("---", "C9631"), false);
    assert.equal(sameMatCode("D", "D"), true);
  });

  test("parses comma-separated and repeated codes, and keeps a D variant as its own question", () => {
    const params = new URLSearchParams();
    params.append("codes", " c9631 , C9631 , C9631D ");
    params.append("codes", "B8471");
    assert.deepEqual(parseMatCodeQuery(params), ["c9631", "C9631D", "B8471"]);
    assert.throws(() => parseMatCodeQuery(new URLSearchParams()), CardError);
    assert.throws(() => parseMatCodeQuery(new URLSearchParams("codes=")), CardError);
    const many = new URLSearchParams();
    many.set("codes", Array.from({ length: 501 }, (_, index) => `C${index}`).join(","));
    assert.throws(() => parseMatCodeQuery(many), CardError);
  });
});

describe("mats in use", () => {
  const helen = row({ cardId: "card-helen", itemCode: "C9631D", stockStatus: "in_stock" });
  const rows: MatUseRow[] = [
    helen,
    row({
      cardId: "card-helen",
      itemCode: "C9631",
      kind: "second_mat",
      stockStatus: "not_in_stock",
    }),
    row({
      cardId: "card-owen",
      itemCode: "B-8471",
      stockStatus: "here",
      customerName: "Owen Blake",
      workOrderNumber: "26531",
      invoiceNumber: "20251",
      pieceIndex: 2,
      pieceCount: 3,
      finishedSize: "36x50",
      listName: "Verified Orders",
    }),
    row({
      cardId: "card-done",
      itemCode: "C9631",
      customerName: "Done Customer",
      workOrderNumber: "10001",
      listName: "Completed 🎊",
      listKind: "done",
    }),
    row({
      cardId: "card-ready",
      itemCode: "C9631D",
      customerName: "Ready Customer",
      workOrderNumber: "10002",
      listName: "Ready to be Archived",
      listKind: "done",
    }),
    row({
      cardId: "card-archived",
      itemCode: "C9631",
      customerName: "Archived Customer",
      workOrderNumber: "10003",
      archived: true,
    }),
    row({
      cardId: "card-template",
      itemCode: "C9631",
      customerName: "Template",
      workOrderNumber: null,
      invoiceNumber: null,
      listName: "Templates",
      listKind: "utility",
    }),
    row({ cardId: "card-frame", itemCode: "C9631", kind: "frame", workOrderNumber: "10004" }),
    row({ cardId: "card-fillet", itemCode: "B8471D", kind: "fillet", workOrderNumber: "10005" }),
  ];

  test("returns the documented example for a shared mat and a mat that is free", () => {
    const result = matsInUse(["C9631", "B8471"], [helen]);
    assert.equal(result.codes[0]?.inUse, true);
    assert.equal(result.codes[1]?.inUse, false);
    assert.deepEqual(result.codes, [
      {
        code: "C9631",
        baseCode: "C9631",
        inUse: true,
        cards: [
          {
            cardId: "card-helen",
            workOrderNumber: "26530",
            invoiceNumber: "20250",
            customerName: "Helen Park",
            list: "Matting",
            listKind: "production",
            finishedSize: "16x20",
            pieceIndex: 1,
            pieceCount: 1,
            materials: [
              {
                itemCode: "C9631D",
                kind: "top_mat",
                kindLabel: "Top mat",
                status: "In Stock",
                statusId: "in_stock",
                size: "32x40",
              },
            ],
          },
        ],
      },
      {
        code: "B8471",
        baseCode: "B8471",
        inUse: false,
        cards: [],
      },
    ]);
  });

  test("skips completed, ready to archive, archived, utility, frames, and fillets", () => {
    const result = matsInUse(["c-9631", "B8471"], rows);
    const c9631 = result.codes[0];
    const b8471 = result.codes[1];
    assert.equal(c9631?.baseCode, "C9631");
    assert.deepEqual(
      c9631?.cards.map((card) => card.cardId),
      ["card-helen"],
    );
    assert.deepEqual(
      c9631?.cards[0]?.materials.map((line) => ({ code: line.itemCode, status: line.status, size: line.size })),
      [
        { code: "C9631D", status: "In Stock", size: "32x40" },
        { code: "C9631", status: "To Order", size: "32x40" },
      ],
    );
    assert.equal(b8471?.inUse, true);
    assert.equal(b8471?.cards[0]?.customerName, "Owen Blake");
    assert.equal(b8471?.cards[0]?.list, "Verified Orders");
    assert.equal(b8471?.cards[0]?.finishedSize, "36x50");
    assert.equal(b8471?.cards[0]?.materials[0]?.itemCode, "B-8471");
    assert.equal(b8471?.cards[0]?.materials[0]?.status, "Here");
    assert.equal(b8471?.cards[0]?.materials[0]?.size, "40x60");
    assert.equal(b8471?.cards[0]?.pieceIndex, 2);
    assert.equal(matsInUse(["C9631DD"], rows).codes[0]?.inUse, false);
    assert.equal(matsInUse(["---"], rows).codes[0]?.cards.length, 0);
  });
});
