import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MaterialKind, StockStatus } from "@/data/board-schema";
import { cardMatchesQuery, cardMatchesSearch, firstVisibleListId, materialCodeMatches, type CardSearchFilters } from "./board-search";
import type { BoardCard, MaterialView } from "./board-types";

function line(kind: MaterialKind, itemCode: string, stockStatus: StockStatus = "in_stock"): MaterialView {
  return { id: `${kind}-${itemCode}`, kind, itemCode, vendor: "", stockStatus, position: 0, description: "", metalOverride: null, metal: false };
}

function card(overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id: "card-1",
    listId: "matting",
    position: 0,
    archived: false,
    title: "Helen Park W.O.26530 Inv.20250 (1/1) 16x20 303-555-0148",
    customerName: "Helen Park",
    phone: "303-555-0148",
    phoneCell: "",
    phoneHome: "",
    phoneWork: "",
    workOrderNumber: "26530",
    invoiceNumber: "20250",
    pieceIndex: 1,
    pieceCount: 1,
    size: "16x20",
    dueDate: null,
    startDate: null,
    createdAt: "2026-12-01T00:00:00.000Z",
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

const open: CardSearchFilters = { q: "", label: "", assignee: "", due: "", material: "", archived: false };

describe("material codes people type", () => {
  test("matches mats, frames, and fillets with or without hyphens, spaces, and case", () => {
    const samples: { query: string; kind: MaterialKind; stored: string }[] = [
      { query: "C9810", kind: "top_mat", stored: "C-9810" },
      { query: "c9810", kind: "second_mat", stored: "C9810" },
      { query: "C 9810", kind: "third_mat", stored: "c-9810" },
      { query: "L210285", kind: "frame", stored: "L-210285" },
      { query: "l210285", kind: "inner_stacked_frame", stored: "L210285" },
      { query: "L 210285", kind: "second_stacked_frame", stored: "l-210285" },
      { query: "AMP7178", kind: "fillet", stored: "AMP-7178" },
      { query: "amp7178", kind: "third_stacked_frame", stored: "AMP7178" },
      { query: "AMP 7178", kind: "frame", stored: "amp-7178" },
      { query: "B8432", kind: "top_mat", stored: "B-8432" },
      { query: "b8432", kind: "fillet", stored: "B8432" },
    ];
    for (const sample of samples) {
      assert.equal(materialCodeMatches(sample.stored, sample.query), true, `${sample.query} → ${sample.stored}`);
      assert.equal(cardMatchesQuery(card({ materials: [line(sample.kind, sample.stored)] }), sample.query), true, sample.query);
    }
  });

  test("a trailing D is the same code, including frames and fillets", () => {
    assert.equal(materialCodeMatches("C9810D", "C9810"), true);
    assert.equal(materialCodeMatches("C-9810", "C9810D"), true);
    assert.equal(materialCodeMatches("B-8432D", "b8432"), true);
    assert.equal(materialCodeMatches("AMP7178", "AMP7178D"), true);
    assert.equal(materialCodeMatches("L210285D", "L-210285"), true);
    assert.equal(materialCodeMatches("C9810DD", "C9810"), false);
  });

  test("a shorter or longer number is a different code", () => {
    assert.equal(materialCodeMatches("C9810", "C981"), false);
    assert.equal(materialCodeMatches("C98101", "C9810"), false);
    assert.equal(materialCodeMatches("L210285", "210285"), false);
    assert.equal(materialCodeMatches("AMP7178", "7178"), false);
    assert.equal(materialCodeMatches("B8432", "B843"), false);
    assert.equal(materialCodeMatches("Unspecified", "C9810"), false);
  });

  test("a code written next to other words still matches that code", () => {
    assert.equal(materialCodeMatches("C9810 White", "C9810"), true);
    assert.equal(materialCodeMatches("AMP7178 / gold", "AMP7178"), true);
    assert.equal(materialCodeMatches("C9810/B8432", "B8432"), true);
    assert.equal(materialCodeMatches("Museum 16x20", "16x20"), true);
    assert.equal(materialCodeMatches("Museum 16x20", "Museum"), true);
  });

  test("punctuation that is not a code matches nothing", () => {
    assert.equal(materialCodeMatches("C-9810", "---"), false);
    assert.equal(materialCodeMatches("C-9810", "   "), false);
  });
});

describe("board search", () => {
  const helen = card({
    id: "helen",
    materials: [line("top_mat", "C-9810"), line("frame", "L-210285"), line("glazing", "Museum 16x20")],
  });
  const owen = card({
    id: "owen",
    customerName: "Owen Blake",
    workOrderNumber: "26531",
    invoiceNumber: "20251",
    phone: "720-555-0199",
    size: "11x14",
    title: "Owen Blake W.O.26531 Inv.20251 (1/1) 11x14 720-555-0199",
    materials: [line("fillet", "AMP-7178"), line("second_mat", "B-8432")],
  });
  const other = card({
    id: "other",
    customerName: "Mina Cole",
    workOrderNumber: "27000",
    invoiceNumber: "20300",
    phone: "303-555-0100",
    title: "Mina Cole W.O.27000 Inv.20300 (1/1) 16x20 303-555-0100",
    materials: [line("top_mat", "C-1634"), line("frame", "LJ-2240")],
  });

  test("a mat, frame, or fillet code lists every open order that used it", () => {
    const cards = [helen, owen, other];
    const ids = (query: string) => cards.filter((item) => cardMatchesSearch(item, { ...open, q: query }, "2026-12-15")).map((item) => item.id);
    assert.deepEqual(ids("C9810"), ["helen"]);
    assert.deepEqual(ids("L210285"), ["helen"]);
    assert.deepEqual(ids("AMP7178"), ["owen"]);
    assert.deepEqual(ids("B8432"), ["owen"]);
    assert.deepEqual(ids("C1634"), ["other"]);
    assert.deepEqual(ids("LJ2240"), ["other"]);
    assert.deepEqual(ids("C9999"), []);
  });

  test("customer, work order, invoice, phone, and size still match as typed", () => {
    assert.equal(cardMatchesQuery(helen, "park"), true);
    assert.equal(cardMatchesQuery(helen, "Helen Park"), true);
    assert.equal(cardMatchesQuery(helen, "26530"), true);
    assert.equal(cardMatchesQuery(helen, "20250"), true);
    assert.equal(cardMatchesQuery(helen, "303-555-0148"), true);
    assert.equal(cardMatchesQuery(card({ phone: "", phoneCell: "303-555-0170", phoneHome: "720-555-0181" }), "555-0181"), true);
    assert.equal(cardMatchesQuery(helen, "16x20"), true);
    assert.equal(cardMatchesQuery(helen, "W.O.26530"), true);
    assert.equal(cardMatchesQuery(helen, "5550148"), false);
    assert.equal(cardMatchesQuery(helen, "Cole"), false);
  });

  test("a code in the description matches a card that has no material rows", () => {
    const bare = card({
      materials: [],
      searchText: "Frame BEL-520668 and fillet ST-170. Top mat C-9810 White.",
    });
    assert.equal(cardMatchesQuery(bare, "BEL520668"), true);
    assert.equal(cardMatchesQuery(bare, "ST170"), true);
    assert.equal(cardMatchesQuery(bare, "C9810"), true);
    assert.equal(cardMatchesQuery(bare, "C981"), false);
    assert.equal(cardMatchesQuery(card({ materials: [], searchText: "" }), "C9810"), false);
  });

  test("search scrolls toward the leftmost column that still has a match", () => {
    const lists = ["verified", "mats", "join"];
    const matches = [
      { listId: "join" },
      { listId: "mats" },
    ];
    assert.equal(firstVisibleListId(lists, matches), "mats");
    assert.equal(firstVisibleListId(lists, []), null);
  });

  test("a text match does not require the code to be on a material", () => {
    const named = card({ customerName: "C9810 Studio", materials: [line("frame", "LJ-1")] });
    assert.equal(cardMatchesQuery(named, "C9810"), true);
  });

  test("open search includes history cards and leaves archived cards for the Archived switch", () => {
    const history = card({
      id: "history",
      historical: true,
      customerName: "Old Order",
      workOrderNumber: "10001",
      invoiceNumber: "100",
      title: "Old Order W.O.10001",
      materials: [line("top_mat", "C9810")],
    });
    const archived = card({
      id: "archived",
      archived: true,
      historical: true,
      customerName: "Archived Order",
      workOrderNumber: "10002",
      invoiceNumber: "101",
      title: "Archived Order W.O.10002",
      materials: [line("fillet", "AMP7178"), line("frame", "L210285")],
    });
    assert.equal(cardMatchesSearch(history, { ...open, q: "C9810" }, "2026-12-15"), true);
    assert.equal(cardMatchesSearch(archived, { ...open, q: "AMP7178" }, "2026-12-15"), false);
    assert.equal(cardMatchesSearch(archived, { ...open, q: "L210285", archived: true }, "2026-12-15"), true);
    assert.equal(cardMatchesSearch(history, { ...open, q: "C9810", archived: true }, "2026-12-15"), false);
  });

  test("label, assignee, due, and material status still narrow a code search", () => {
    const labeled = card({
      labels: [{ id: "rush", name: "Rush", color: "#000" }],
      assignees: [{ id: "person-1", name: "Avery" }],
      dueDate: "2026-12-18",
      overdue: false,
      materials: [line("top_mat", "C9810", "not_in_stock")],
    });
    const today = "2026-12-15";
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", label: "rush" }, today), true);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", label: "other" }, today), false);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", assignee: "person-1" }, today), true);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", assignee: "none" }, today), false);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", due: "week" }, today), true);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", due: "overdue" }, today), false);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", due: "none" }, today), false);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", material: "not_in_stock" }, today), true);
    assert.equal(cardMatchesSearch(labeled, { ...open, q: "C9810", material: "in_stock" }, today), false);
  });

  test("a due date more than a week out is outside the week filter", () => {
    const later = card({ dueDate: "2026-12-30", materials: [line("fillet", "AMP7178")] });
    assert.equal(cardMatchesSearch(later, { ...open, q: "AMP7178", due: "week" }, "2026-12-15"), false);
  });
});
