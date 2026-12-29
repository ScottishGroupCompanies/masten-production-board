import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tidyContact } from "./contact";
import { cardTitle } from "./format";
import { displayPhoneFields, explicitPhoneKind, phoneKindFromLabel, resolveStoredPhones, unmatchedSavedPhone } from "./phones";

describe("labeled phones", () => {
  test("maps Lifesaver labels onto cell, home, and work", () => {
    assert.equal(phoneKindFromLabel("Cell"), "cell");
    assert.equal(phoneKindFromLabel("Home"), "home");
    assert.equal(phoneKindFromLabel("Work"), "work");
    assert.equal(phoneKindFromLabel(" mobile "), "cell");
    assert.equal(phoneKindFromLabel("Office"), "work");
    assert.equal(phoneKindFromLabel("Spouse"), null);

    const stored = resolveStoredPhones({
      phones: [
        { label: "Cell", number: "303-555-0101" },
        { label: "Home", number: "303-555-0102" },
        { label: "Work", phone: "303-555-0103" },
        { label: "Spouse", number: "720-555-0199" },
      ],
    });
    assert.deepEqual(stored, {
      phone: "303-555-0101",
      cell: "303-555-0101",
      home: "303-555-0102",
      work: "303-555-0103",
    });
    assert.equal(
      cardTitle({
        customerName: "Elena Vasquez",
        workOrderNumber: "26523",
        invoiceNumber: "20243",
        pieceIndex: 1,
        pieceCount: 1,
        size: "16 x 20",
        phone: stored.phone,
      }),
      "Elena Vasquez W.O. 26523 Inv.# 20243 (1/1) 16 x 20 303-555-0101",
    );
  });

  test("keeps the title number when labeled phones arrive later", () => {
    const stored = resolveStoredPhones(
      {
        phoneHome: "303-555-0102",
        phones: [{ label: "Cell", number: "303-555-0101" }],
      },
      { phone: "303-555-0199", cell: "", home: "", work: "" },
    );
    assert.equal(stored.phone, "303-555-0199");
    assert.equal(stored.cell, "303-555-0101");
    assert.equal(stored.home, "303-555-0102");
    assert.equal(stored.work, "");
    assert.equal(unmatchedSavedPhone(stored.phone, stored), "303-555-0199");
  });

  test("a single labeled update does not clear the other numbers", () => {
    const stored = resolveStoredPhones(
      { phoneCell: "303-555-0111" },
      { phone: "303-555-0199", cell: "303-555-0101", home: "303-555-0102", work: "303-555-0103" },
    );
    assert.equal(stored.phone, "303-555-0199");
    assert.equal(stored.cell, "303-555-0111");
    assert.equal(stored.home, "303-555-0102");
    assert.equal(stored.work, "303-555-0103");
  });

  test("an explicit phone still sets the title, and a matching saved number is not shown twice", () => {
    const stored = resolveStoredPhones({
      phone: "303-555-0148",
      phoneCell: "(303) 555-0148",
      phoneWork: "720-555-0160",
    });
    assert.equal(stored.phone, "303-555-0148");
    assert.equal(unmatchedSavedPhone(stored.phone, stored), "");
    assert.equal(unmatchedSavedPhone("720-555-0160", stored), "");
  });

  test("shows the old phone in the labeled field and does not guess a bare number", () => {
    assert.equal(explicitPhoneKind("Cell 303-555-0199", "303-555-0199"), "cell");
    assert.equal(explicitPhoneKind("Home: (303) 555-0199", "303-555-0199"), "home");
    assert.equal(explicitPhoneKind("Cell", "303-555-0199"), "cell");
    assert.equal(explicitPhoneKind("Home phone", "303-555-0199"), "home");
    assert.equal(explicitPhoneKind("", "303-555-0199"), null);
    assert.equal(explicitPhoneKind("303-555-0199", "303-555-0199"), null);
    assert.equal(explicitPhoneKind("Cell 303-555-0199, Work 303-555-0199", "303-555-0199"), null);
    assert.equal(explicitPhoneKind("Call after 5", "303-555-0199"), null);

    assert.deepEqual(
      displayPhoneFields({ phone: "303-555-0199", cell: "", home: "", work: "", additional: "Work 303-555-0199" }),
      { cell: "", home: "", work: "303-555-0199" },
    );
    assert.deepEqual(
      displayPhoneFields({ phone: "303-555-0199", cell: "", home: "", work: "" }),
      { cell: "", home: "", work: "" },
    );
    assert.deepEqual(
      displayPhoneFields({ phone: "303-555-0199", cell: "303-555-0101", home: "", work: "", additional: "Cell" }),
      { cell: "303-555-0101", home: "", work: "" },
    );
  });

  test("drops every stored customer number from additional contact", () => {
    const tidied = tidyContact(
      "Cell 303-555-0101, home 303-555-0102, spouse 720-555-0199, elena@studio.test",
      ["303-555-0101", "303-555-0102", "303-555-0199"],
      "",
    );
    assert.equal(tidied.email, "elena@studio.test");
    assert.match(tidied.additional, /720-555-0199/);
    assert.doesNotMatch(tidied.additional, /303-555-0101/);
    assert.doesNotMatch(tidied.additional, /303-555-0102/);
  });
});
