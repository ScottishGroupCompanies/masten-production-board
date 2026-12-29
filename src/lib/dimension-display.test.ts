import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatDimensionDisplay } from "./dimension-display";

describe("dimension display", () => {
  test("puts one space on each side of the x and keeps fractions", () => {
    assert.equal(formatDimensionDisplay("15 3/4x20"), "15 3/4 x 20");
    assert.equal(formatDimensionDisplay("18 3/4X15 3/4"), "18 3/4 x 15 3/4");
    assert.equal(formatDimensionDisplay("16x20"), "16 x 20");
    assert.equal(formatDimensionDisplay("16 × 20"), "16 x 20");
    assert.equal(formatDimensionDisplay("15 3/4 x 20"), "15 3/4 x 20");
    assert.equal(formatDimensionDisplay("18 3/4 x 15 3/4"), "18 3/4 x 15 3/4");
  });

  test("leaves non-dimension text alone", () => {
    assert.equal(formatDimensionDisplay("check size"), "check size");
    assert.equal(formatDimensionDisplay("qty 2"), "qty 2");
    assert.equal(formatDimensionDisplay(""), "");
  });
});
