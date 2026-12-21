import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isPullableKind, pullItemKey, pullRecordKey, sortInStockLines, unpulledCount } from "./in-stock";

describe("in stock pull helpers", () => {
  test("lists mats and fillets and leaves frames, glass, and foam off", () => {
    assert.equal(isPullableKind("top_mat"), true);
    assert.equal(isPullableKind("second_mat"), true);
    assert.equal(isPullableKind("third_mat"), true);
    assert.equal(isPullableKind("fillet"), true);
    assert.equal(isPullableKind("Fillets"), true);
    assert.equal(isPullableKind("frame"), false);
    assert.equal(isPullableKind("glazing"), false);
    assert.equal(isPullableKind("backing"), false);
  });

  test("matches item codes with or without hyphens", () => {
    assert.equal(pullItemKey("C-1634"), "C1634");
    assert.equal(pullItemKey("c1634"), "C1634");
    assert.equal(pullRecordKey("card-1", "Fillets", "L-88"), "card-1\nfillet\nL88");
  });

  test("puts unpulled lines first and counts them", () => {
    const sorted = sortInStockLines([
      { pulled: true, vendor: "Crescent", dueDate: "2026-11-01", itemCode: "C-1" },
      { pulled: false, vendor: "Larson", dueDate: "2026-12-01", itemCode: "L-2" },
      { pulled: false, vendor: "Bainbridge", dueDate: "2026-11-15", itemCode: "B-3" },
    ]);
    assert.deepEqual(
      sorted.map((line) => line.itemCode),
      ["B-3", "L-2", "C-1"],
    );
    assert.equal(unpulledCount(sorted), 2);
  });
});
