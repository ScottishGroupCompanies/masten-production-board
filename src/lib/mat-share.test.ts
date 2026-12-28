import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cardHasSbMat, shareMatNote, textMentionsSbMat } from "./mat-share";
import type { MatUseRow } from "./mat-in-use";

function row(partial: Partial<MatUseRow> & Pick<MatUseRow, "cardId" | "itemCode" | "customerName">): MatUseRow {
  return {
    kind: "top_mat",
    stockStatus: "in_stock",
    workOrderNumber: "100",
    invoiceNumber: null,
    pieceIndex: 1,
    pieceCount: 1,
    finishedSize: "16x20",
    listName: "Matting",
    listKind: "production",
    archived: false,
    ...partial,
  };
}

describe("shared mat and SB Mat notes", () => {
  test("lists every other active order that uses the same mat code", () => {
    const note = shareMatNote(
      "C-9601",
      { cardId: "card-a", workOrderNumber: "26613" },
      [
        row({ cardId: "card-a", itemCode: "C9601", customerName: "Tom Radow", workOrderNumber: "26613" }),
        row({ cardId: "card-b", itemCode: "C9601D", customerName: "Taylor Hollan", workOrderNumber: "26614" }),
        row({ cardId: "card-c", itemCode: "B8108", customerName: "Other", workOrderNumber: "26615" }),
        row({ cardId: "card-d", kind: "fillet", itemCode: "C9601", customerName: "Fillet", workOrderNumber: "26616" }),
      ],
    );
    assert.equal(note, "You might be able to share this mat with W.O. 26614 (Taylor Hollan)");
  });

  test("detects an SB Mat charge from the stored flag or explicit card text", () => {
    assert.equal(cardHasSbMat({ sbMat: 1 }), true);
    assert.equal(cardHasSbMat({ artDescription: "Portrait, SB Mat charge" }), true);
    assert.equal(textMentionsSbMat("shadowbox mat lining"), true);
    assert.equal(cardHasSbMat({ artDescription: "Graphite study" }), false);
  });
});
