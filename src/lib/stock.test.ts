import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseStatus, statusLabel, statusShort } from "@/data/board-schema";
import { foldFilletInputs } from "./fillets";
import { ORDER_PLACED, placementDecision, placementNote } from "./order-placement";
import { canEditBoard, isDiscontinuedPath } from "./access";
import { isRedoAlias, isRemovedList, isRetiredEmptyColumn, listKey } from "./board-lists";
import { tidyContact } from "./contact";
import {
  codeKey,
  frontMaterialLines,
  coerceStatus,
  defaultStatusFor,
  discontinuedStems,
  matchesDiscontinued,
  matOrderSizeLabel,
  parseDimensions,
  resolveDimensions,
  statusFromSheet,
} from "./stock";

describe("card front materials", () => {
  test("keeps two different frames and a fillet, and does not relabel the second frame", () => {
    const lines = frontMaterialLines([
      { id: "a", kind: "frame", itemCode: "BEL520668", stockStatus: "not_in_stock" as const, position: 0 },
      { id: "b", kind: "frame", itemCode: "ST170", stockStatus: "not_in_stock" as const, position: 1 },
      { id: "c", kind: "fillet", itemCode: "L151", stockStatus: "in_stock" as const, position: 2 },
      { id: "d", kind: "frame", itemCode: "BEL-520668", stockStatus: "here" as const, position: 3 },
    ]);
    assert.deepEqual(lines.map((line) => [line.kind, line.itemCode, line.stockStatus]), [
      ["frame", "BEL520668", "not_in_stock"],
      ["frame", "ST170", "not_in_stock"],
      ["fillet", "L151", "in_stock"],
    ]);
  });
});

describe("retired lists", () => {
  test("matches David's six columns and not the columns that stay", () => {
    assert.equal(isRemovedList("Measure Stack"), true);
    assert.equal(isRemovedList("Measure Stacked Frame"), true);
    assert.equal(isRemovedList("Past Due - PRIORITY"), true);
    assert.equal(isRemovedList("Past Due Priority"), true);
    assert.equal(isRemovedList("Reed Projects"), true);
    assert.equal(isRemovedList("New List"), true);
    assert.equal(isRemovedList("Text Message"), true);
    assert.equal(isRemovedList("Text Messages"), true);
    assert.equal(isRemovedList("Estimate/Quote"), true);
    assert.equal(isRemovedList("Estimates/Quotes"), true);
    assert.equal(isRemovedList("New Work Orders"), false);
    assert.equal(isRemovedList("Verified Orders"), false);
    assert.equal(isRemovedList("Re-do's"), false);
    assert.equal(isRemovedList("Stalled"), false);
    assert.equal(isRemovedList("On Order Sheet"), false);
    assert.equal(isRemovedList("Verify Mat Before Ordering"), false);
    assert.equal(isRemovedList("On Spreadsheet"), false);
    assert.equal(isRetiredEmptyColumn("On Order Sheet"), true);
    assert.equal(isRetiredEmptyColumn("Verify Mat Before Ordering"), true);
    assert.equal(isRetiredEmptyColumn("On Spreadsheet"), true);
    assert.equal(isRetiredEmptyColumn("Verified Orders"), false);
    assert.equal(isRetiredEmptyColumn("Re-do's"), false);
    assert.equal(isRetiredEmptyColumn("Order(s) Placed"), false);
    assert.equal(listKey("Past Due - PRIORITY"), "past due priority");
  });

  test("renames Jersey Reduce and Jersey Re-Do's only", () => {
    assert.equal(isRedoAlias("Jersey Reduce"), true);
    assert.equal(isRedoAlias("Jersey Re-Do's"), true);
    assert.equal(isRedoAlias("Re-do's"), false);
    assert.equal(isRedoAlias("Chop and Join"), false);
  });
});

describe("merged material status", () => {
  test("collapses shop-status spellings that mean the same thing", () => {
    assert.equal(parseStatus("Order Placed"), "ordered");
    assert.equal(parseStatus("On Order"), "ordered");
    assert.equal(parseStatus("on_order"), "ordered");
    assert.equal(parseStatus("Ordered"), "ordered");
    assert.equal(parseStatus("VERIFY"), "needs_human_check");
    assert.equal(parseStatus("Check Stock"), "needs_human_check");
    assert.equal(parseStatus("STATUS ?"), "needs_human_check");
    assert.equal(parseStatus("B.O. / OS"), "backorder");
    assert.equal(parseStatus("B.O / O.S."), "backorder");
    assert.equal(parseStatus("Backordered DO NOT USE"), "backorder");
    assert.equal(parseStatus("Here"), "here");
    assert.equal(parseStatus("Here & Joined"), "here_joined");
    assert.equal(parseStatus("Typeset Done"), "done");
    assert.equal(parseStatus("Here or Shared DO NOT USE"), "shared");
    assert.equal(parseStatus("On Order Sheet"), "on_order_sheet");
    assert.equal(statusLabel("ordered"), "Order Placed");
    assert.equal(statusShort("ordered"), "Order Placed");
  });

  test("a sheet check does not wipe a more specific in-shop status", () => {
    const inStock = discontinuedStems(["C9893"]);
    const stems = discontinuedStems([]);
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9893", current: "here_joined", inStock, stems }),
      null,
    );
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9999", current: "on_order_sheet", inStock, stems }),
      null,
    );
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9893", current: "here_joined", inStock: discontinuedStems([]), stems: discontinuedStems(["C9893D"]) }),
      null,
    );
  });
});

describe("fillets are material rows", () => {
  test("maps a separate fillets payload onto Fillet rows and drops the custom field", () => {
    const folded = foldFilletInputs(
      [{ kind: "frame", itemCode: "LJ-1", stockStatus: "not_in_stock" }],
      ["L-27", { code: "L151", vendor: "CDNV", stockStatus: "in_stock" }],
      { "Fillet(s)": "Here", Art: "Here" },
    );
    assert.deepEqual(
      folded.materials?.map((line) => line.kind + ":" + line.itemCode),
      ["frame:LJ-1", "fillet:L-27", "fillet:L151"],
    );
    assert.equal(folded.materials?.find((line) => line.itemCode === "L-27")?.shopStatus, "Here");
    assert.equal(folded.materials?.find((line) => line.itemCode === "L151")?.stockStatus, "in_stock");
    assert.equal(folded.customFields?.["Fillet(s)"], undefined);
    assert.equal(folded.customFields?.Art, "Here");
  });

  test("does not add a fillet code that is already a material", () => {
    const folded = foldFilletInputs(
      [{ kind: "fillets", itemCode: "L-27", stockStatus: "here" }],
      ["L-27"],
      undefined,
    );
    assert.equal(folded.materials?.length, 1);
    assert.equal(folded.materials?.[0].kind, "fillet");
  });
});

describe("mat order size", () => {
  test("uses 32x40, then 40x60, then check size, in either orientation", () => {
    assert.equal(matOrderSizeLabel("16x20"), "32x40");
    assert.equal(matOrderSizeLabel("20 x 16"), "32x40");
    assert.equal(matOrderSizeLabel("32x40"), "32x40");
    assert.equal(matOrderSizeLabel("40x32"), "32x40");
    assert.equal(matOrderSizeLabel("32x41"), "40x60");
    assert.equal(matOrderSizeLabel("41×32"), "40x60");
    assert.equal(matOrderSizeLabel("40x60"), "40x60");
    assert.equal(matOrderSizeLabel("41x60"), "check size");
    assert.equal(matOrderSizeLabel("60x41"), "check size");
    assert.equal(matOrderSizeLabel("oval"), "check size");
  });
});

describe("discontinued mat codes", () => {
  test("matches with or without a trailing D and ignores hyphens", () => {
    const stems = discontinuedStems(["C-9893D", "WB123"]);
    assert.equal(matchesDiscontinued("C9893", stems), true);
    assert.equal(matchesDiscontinued("c9893d", stems), true);
    assert.equal(matchesDiscontinued("C-9893", stems), true);
    assert.equal(matchesDiscontinued("WB123D", stems), true);
    assert.equal(matchesDiscontinued("WB-123", stems), true);
    assert.equal(matchesDiscontinued("C9894", stems), false);
    assert.equal(codeKey(" c-9893d "), "C9893D");
  });

  test("never leaves a discontinued mat as To Order or On Order", () => {
    const stems = discontinuedStems(["C9893D"]);
    assert.equal(coerceStatus("top_mat", "C-9893", "not_in_stock", stems), "discontinued_attention");
    assert.equal(coerceStatus("top_mat", "C9893D", "ordered", stems), "discontinued_attention");
    assert.equal(coerceStatus("top_mat", "C9893", "in_stock", stems), "in_stock");
    assert.equal(coerceStatus("top_mat", "C9893", "here", stems), "here");
    assert.equal(coerceStatus("frame", "C9893", "not_in_stock", stems), "not_in_stock");
    assert.equal(coerceStatus("glazing", "Museum", "not_in_stock", stems), "in_stock");
    assert.equal(coerceStatus("backing", "Foam", "ordered", stems), "in_stock");
  });
});

describe("stock rules", () => {
  test("frames default to To Order and glass and foam default to In Stock", () => {
    assert.equal(defaultStatusFor("frame"), "not_in_stock");
    assert.equal(defaultStatusFor("inner_stacked_frame"), "not_in_stock");
    assert.equal(defaultStatusFor("glazing"), "in_stock");
    assert.equal(defaultStatusFor("backing"), "in_stock");
    assert.equal(defaultStatusFor("fillet"), "needs_human_check");
    assert.equal(defaultStatusFor("top_mat"), "needs_human_check");
  });

  test("a sheet re-check marks a mat In Stock even when it was On Order", () => {
    const inStock = discontinuedStems(["C9893"]);
    const stems = discontinuedStems([]);
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C-9893", current: "ordered", inStock, stems }),
      "in_stock",
    );
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9999", current: "ordered", inStock, stems }),
      null,
    );
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9999", current: "in_stock", inStock, stems }),
      "not_in_stock",
    );
    assert.equal(
      statusFromSheet({ kind: "frame", itemCode: "LJ-1", current: "in_stock", inStock, stems }),
      null,
    );
    assert.equal(
      statusFromSheet({ kind: "glazing", itemCode: "Museum", current: "not_in_stock", inStock, stems }),
      null,
    );
  });

  test("a discontinued mat missing from the sheet needs attention and never goes to To Order", () => {
    const inStock = discontinuedStems([]);
    const stems = discontinuedStems(["C9893D"]);
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9893", current: "ordered", inStock, stems }),
      "discontinued_attention",
    );
    assert.equal(
      statusFromSheet({ kind: "top_mat", itemCode: "C9893", current: "in_stock", inStock: discontinuedStems(["C9893"]), stems }),
      null,
    );
  });
});

describe("dimensions and contact", () => {
  test("fills dimensions from the order size or the art description", () => {
    assert.equal(resolveDimensions({ size: "16 x 20" }), "16x20");
    assert.equal(resolveDimensions({ dimensions: "32×41" }), "32x41");
    assert.equal(resolveDimensions({ artDescription: "Oil, 11 x 14, signed." }), "11x14");
    assert.equal(resolveDimensions({ size: "16x20", artDescription: "11x14" }), "16x20");
  });

  test("keeps mixed fractions instead of reading the slash as the size", () => {
    assert.equal(resolveDimensions({ size: "21 3/8 x 25 3/8" }), "21 3/8x25 3/8");
    assert.equal(resolveDimensions({ dimensions: "21 3/8 × 25 3/8" }), "21 3/8x25 3/8");
    assert.equal(resolveDimensions({ artDescription: "Piece is 21 3/8 x 25 3/8 overall." }), "21 3/8x25 3/8");
    const parsed = parseDimensions("21 3/8 x 25 3/8");
    assert.ok(parsed);
    assert.ok(Math.abs(parsed.width - 21.375) < 0.0001);
    assert.ok(Math.abs(parsed.height - 25.375) < 0.0001);
    assert.equal(matOrderSizeLabel("21 3/8 x 25 3/8"), "32x40");
    assert.equal(resolveDimensions({ size: "3/8 x 1/2" }), "3/8x1/2");
  });

  test("keeps the email and drops only the duplicate customer phone", () => {
    const tidied = tidyContact("303-555-0199, maya@studio.test, spouse 720-555-0100", "303-555-0199", "");
    assert.equal(tidied.email, "maya@studio.test");
    assert.match(tidied.additional, /720-555-0100/);
    assert.doesNotMatch(tidied.additional, /303-555-0199/);
    assert.doesNotMatch(tidied.additional, /maya@studio.test/);
  });
});

describe("order placed move", () => {
  test("moves a Verified Orders card only when every material is accounted for", () => {
    const lines = [
      { kind: "frame", stockStatus: "ordered" },
      { kind: "top_mat", stockStatus: "in_stock" },
      { kind: "fillet", stockStatus: "here_joined" },
      { kind: "glazing", stockStatus: "needs_human_check" },
      { kind: "backing", stockStatus: "not_in_stock" },
    ];
    assert.equal(placementDecision({ listName: "Verified Orders", autoOrderPlaced: false, lines }), "place");
    assert.equal(placementDecision({ listName: "New Work Orders", autoOrderPlaced: false, lines }), "place");
    assert.equal(
      placementDecision({
        listName: "Verified Orders",
        autoOrderPlaced: false,
        lines: [
          { kind: "frame", stockStatus: "in_stock" },
          { kind: "top_mat", stockStatus: "in_stock" },
          { kind: "glazing", stockStatus: "in_stock" },
        ],
      }),
      "place",
    );
    assert.match(placementNote("place"), /Verified Orders/);
    assert.match(placementNote("return"), /Verified Orders/);
    assert.equal(ORDER_PLACED, "Order(s) Placed");
    assert.equal(
      placementDecision({
        listName: "New Work Orders",
        autoOrderPlaced: false,
        lines: [...lines, { kind: "top_mat", stockStatus: "not_in_stock" }],
      }),
      "stay",
    );
    assert.equal(
      placementDecision({
        listName: "New Work Orders",
        autoOrderPlaced: false,
        lines: [...lines, { kind: "frame", stockStatus: "needs_human_check" }],
      }),
      "stay",
    );
    assert.equal(
      placementDecision({
        listName: "New Work Orders",
        autoOrderPlaced: false,
        lines: [...lines, { kind: "top_mat", stockStatus: "discontinued_attention" }],
      }),
      "stay",
    );
    assert.equal(
      placementDecision({ listName: "Chop and Join", autoOrderPlaced: false, lines }),
      "stay",
    );
  });

  test("sends an auto-moved card back only from Order(s) Placed", () => {
    const blocked = [{ kind: "frame", stockStatus: "not_in_stock" }];
    assert.equal(
      placementDecision({ listName: "Order(s) Placed", autoOrderPlaced: true, lines: blocked }),
      "return",
    );
    assert.equal(
      placementDecision({ listName: "Order(s) Placed", autoOrderPlaced: false, lines: blocked }),
      "stay",
    );
    assert.equal(
      placementDecision({ listName: "Matting", autoOrderPlaced: true, lines: blocked }),
      "stay",
    );
  });
});

describe("board access", () => {
  test("full access can edit the board and marketing cannot", () => {
    assert.equal(canEditBoard("admin"), true);
    assert.equal(canEditBoard("marketing"), false);
    assert.equal(canEditBoard("staff"), false);
    assert.equal(canEditBoard("guest"), false);
    assert.equal(isDiscontinuedPath("/discontinued"), true);
    assert.equal(isDiscontinuedPath("/discontinued/new"), true);
    assert.equal(isDiscontinuedPath("/"), false);
  });
});
