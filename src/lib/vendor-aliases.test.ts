import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { canonicalVendorName, vendorMatchKey } from "./vendor-aliases";

describe("vendor aliases", () => {
  test("merges AMPF, AMPF Molding, and ampf molding", () => {
    assert.equal(vendorMatchKey("AMPF"), vendorMatchKey("AMPF Molding"));
    assert.equal(vendorMatchKey("AMPF Molding"), vendorMatchKey("ampf molding"));
    assert.equal(canonicalVendorName("AMPF"), "AMPF Molding");
    assert.equal(canonicalVendorName("ampf molding"), "AMPF Molding");
    assert.equal(canonicalVendorName("AMPF Molding", ["AMPF", "AMPF Molding"]), "AMPF Molding");
  });

  test("keeps distinct vendors separate", () => {
    assert.notEqual(vendorMatchKey("Larson"), vendorMatchKey("Crescent"));
    assert.notEqual(vendorMatchKey("Bainbridge"), vendorMatchKey("Artique"));
    assert.notEqual(vendorMatchKey("CDNV"), vendorMatchKey("DC"));
    assert.equal(canonicalVendorName("Larson"), "Larson");
    assert.equal(canonicalVendorName("Crescent"), "Crescent");
  });

  test("ignores case, punctuation, and a generic suffix when no alias is mapped", () => {
    assert.equal(vendorMatchKey("Larson-Juhl"), vendorMatchKey("larson juhl"));
    assert.equal(vendorMatchKey("Bainbridge Frames"), vendorMatchKey("Bainbridge"));
    assert.equal(canonicalVendorName("crescent", ["Crescent", "crescent", "Crescent"]), "Crescent");
  });
});
