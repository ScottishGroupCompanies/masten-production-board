import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  formatUsedFor,
  inventoryHintText,
  inventoryItemMatches,
  inventorySizeText,
  normalizeLocation,
  normalizeVendor,
  parseAvailability,
  parseInventoryKind,
  parseMatSize,
  appendInventoryNote,
  formatReservationNote,
  isReservationNoteLine,
  noteHasWorkOrder,
  removeReservationNote,
  parseReservationNote,
  groupReservedInventory,
  reservedPieceCount,
  type InventoryItem,
} from "./inventory-model";
import { normalizeInventoryInput } from "./inventory";

function sample(partial: Partial<InventoryItem>): InventoryItem {
  return {
    id: "1",
    kind: "mat",
    vendor: "Crescent",
    code: "C1101",
    codeKey: "C1101",
    description: "",
    availability: "available",
    width: "32",
    height: "16 5/8",
    sizeLabel: "32 x 16 5/8",
    pieces: null,
    stickLengths: "",
    totalFootage: "",
    location: "",
    notes: "",
    status: "in_stock",
    usedFor: "",
    usedWorkOrder: "",
    usedInvoice: "",
    source: "",
    raw: null,
    createdBy: "",
    createdByUserId: null,
    updatedBy: "",
    updatedByUserId: null,
    createdAt: "",
    updatedAt: "",
    ...partial,
  };
}

describe("inventory helpers", () => {
  test("parses kinds, availability, vendors, and locations from the shop sheets", () => {
    assert.equal(parseInventoryKind("Mats"), "mat");
    assert.equal(parseInventoryKind("fillets"), "fillet");
    assert.equal(parseAvailability("AV"), "available");
    assert.equal(parseAvailability("DISC"), "discontinued");
    assert.equal(parseAvailability("?"), "available");
    assert.equal(normalizeVendor("mat", "CRESCENT 4 PLY"), "Crescent");
    assert.equal(normalizeVendor("fillet", "L (Larson)"), "Larson");
    assert.equal(normalizeLocation("T 12"), "T12");
    assert.deepEqual(parseMatSize("32 x 16 5/8"), { width: "32", height: "16 5/8", sizeLabel: "32 x 16 5/8" });
  });

  test("reads sheet column names into one inventory row", () => {
    const mat = normalizeInventoryInput({
      kind: "mat",
      vendor: "bainbridge",
      "mat number": "B4001",
      size: "32 X 22",
    });
    assert.equal(mat.code, "B4001");
    assert.equal(mat.sizeLabel, "32 X 22");
    const fillet = normalizeInventoryInput({
      kind: "fillet",
      Vendor: "L",
      "Fillet Number": "150CG",
      "Description/Color": "EUROPEAN GOLD",
      WIDTH: "1/4",
      "AVAILABLE or DISCONTINUED": "AV",
      "# OF PIECES": 5,
      "STICK LENGTH & QUANTITY": "96'' (4 sticks), 60'' (1 stick)",
      "TOTAL FOOTAGE": "80.3",
      LOCATION: "T1",
    });
    assert.equal(fillet.code, "150CG");
    assert.equal(fillet.location, "T1");
    assert.equal(fillet.stickLengths?.includes("96"), true);
  });

  test("formats used notes and matches search text", () => {
    assert.equal(formatUsedFor({ workOrder: "26596", invoice: "20366" }), "Used for W.O. 26596 / Inv 20366");
    const item = sample({});
    assert.equal(inventoryItemMatches(item, "C-1101"), true);
    assert.equal(inventoryItemMatches(item, "16 5/8"), true);
    const reserved = sample({
      notes: "Keep this.\nFor W.O. 26596, Inv 20366, Sample Customer (added 12/21 by automation)",
    });
    assert.equal(inventoryItemMatches(reserved, "26596"), true);
    assert.equal(isReservationNoteLine("For W.O. 26596, Inv 20366, Sample Customer (added 12/21 by automation)"), true);
    assert.equal(
      formatReservationNote({ workOrder: "26596", invoice: "20366", customer: "Sample Customer", addedOn: "12/21" }),
      "For W.O. 26596, Inv 20366, Sample Customer (added 12/21 by automation)",
    );
    assert.equal(noteHasWorkOrder(reserved.notes, "26596"), true);
    assert.equal(noteHasWorkOrder(reserved.notes, "2659"), false);
    assert.equal(appendInventoryNote("Keep this.", "For W.O. 1, Inv 2, A (added 12/21 by automation)"), "Keep this.\nFor W.O. 1, Inv 2, A (added 12/21 by automation)");
    assert.equal(removeReservationNote(reserved.notes, "26596"), "Keep this.");
    assert.deepEqual(parseReservationNote("For W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)"), {
      workOrder: "26613",
      invoice: "20409",
      customer: "Tom Radow",
      line: "For W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)",
    });
    const reservedItems = [
      sample({
        id: "c9601",
        code: "C9601",
        notes: "For W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)",
      }),
      sample({
        id: "b8108",
        code: "B8108",
        vendor: "Bainbridge",
        notes: "For W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)",
      }),
      sample({
        id: "conflict",
        code: "C9579",
        notes:
          "For W.O. 26614, Inv 20410, Taylor Hollan (added 12/21 by automation)\nFor W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)",
      }),
      sample({ id: "used", code: "C1", status: "used", notes: "For W.O. 26613, Inv 20409, Tom Radow (added 12/21 by automation)" }),
    ];
    const groups = groupReservedInventory(reservedItems, [
      {
        workOrder: "26613",
        invoice: "20409",
        customer: "Tom Radow",
        listName: "Matting",
        listKind: "production",
        archived: false,
        active: true,
        cardId: "card-1",
      },
    ]);
    assert.deepEqual(
      groups.map((group) => group.workOrder),
      ["26614", "26613"],
    );
    assert.equal(reservedPieceCount(groups), 4);
    assert.equal(groups[0]?.staleHint, "Order no longer active · no card");
    assert.equal(groupReservedInventory(reservedItems, [], "26613").every((group) => group.workOrder === "26613" || group.pieces.every((piece) => piece.note.workOrder === "26613")), true);
    assert.equal(groups[1]?.listName, "Matting");
    assert.equal(groups[1]?.pieces.some((piece) => piece.conflict), true);
    assert.equal(groupReservedInventory(reservedItems, [], "26614")[0]?.workOrder, "26614");
    assert.equal(inventorySizeText(item), "32 x 16 5/8");
    assert.equal(
      inventoryHintText([
        sample({ kind: "fillet", location: "T3", width: "1/4", pieces: 4, stickLengths: "99, 78", totalFootage: "23.6", sizeLabel: "" }),
      ]),
      'T3 · 1/4" · 4 pc · 99, 78 · 23.6 ft',
    );
  });
});
