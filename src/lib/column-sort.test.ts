import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { planCardMove, type DragCard } from "./board-drag";
import {
  COLUMN_SORT_STORAGE_KEY,
  compareColumnCards,
  planMoveWithColumnSort,
  readColumnSorts,
  sortColumnCards,
  writeColumnSorts,
  type ColumnSort,
  type SortableCard,
} from "./column-sort";

function card(overrides: Partial<SortableCard> & Pick<SortableCard, "id">): SortableCard {
  return {
    position: 0,
    customerName: overrides.id,
    dueDate: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function ids(cards: SortableCard[], sort: ColumnSort): string[] {
  return sortColumnCards(cards, sort).map((item) => item.id);
}

function drag(id: string, listId: string, position: number): DragCard {
  return { id, listId, position, archived: false };
}

describe("sortColumnCards", () => {
  const cards = [
    card({ id: "b", position: 1000, customerName: "Maya", dueDate: "2026-12-20", createdAt: "2026-03-01T00:00:00.000Z" }),
    card({ id: "a", position: 0, customerName: "elena", dueDate: null, createdAt: "2026-11-01T00:00:00.000Z" }),
    card({ id: "c", position: 2000, customerName: "Elena", dueDate: "2026-12-01", createdAt: "" }),
    card({ id: "d", position: 500, customerName: "Customer 10", dueDate: "2026-12-01", createdAt: "not-a-date" }),
    card({ id: "e", position: 400, customerName: "Customer 2", dueDate: "  ", createdAt: "2026-01-01T00:00:00.000Z" }),
  ];

  test("manual order follows stored position, then id", () => {
    assert.deepEqual(ids(cards, "manual"), ["a", "e", "d", "b", "c"]);
    const tied = [
      card({ id: "z", position: 5, customerName: "Same" }),
      card({ id: "m", position: 5, customerName: "Same" }),
    ];
    assert.deepEqual(ids(tied, "manual"), ["m", "z"]);
    assert.equal(compareColumnCards("manual", tied[0], tied[1]) > 0, true);
  });

  test("date created newest first puts unknown dates last", () => {
    assert.deepEqual(ids(cards, "created-desc"), ["a", "b", "e", "d", "c"]);
  });

  test("date created oldest first puts unknown dates last", () => {
    assert.deepEqual(ids(cards, "created-asc"), ["e", "b", "a", "d", "c"]);
  });

  test("customer name is A to Z, case-insensitive, with numeric chunks", () => {
    assert.deepEqual(ids(cards, "name-asc"), ["e", "d", "a", "c", "b"]);
    const sameName = [
      card({ id: "later", position: 20, customerName: "  Elena  " }),
      card({ id: "sooner", position: 10, customerName: "elena" }),
    ];
    assert.deepEqual(ids(sameName, "name-asc"), ["sooner", "later"]);
  });

  test("due date is soonest first and undated cards go last", () => {
    assert.deepEqual(ids(cards, "due-asc"), ["d", "c", "b", "a", "e"]);
    const sameDay = [
      card({ id: "second", position: 2, dueDate: "2026-12-01" }),
      card({ id: "first", position: 1, dueDate: "2026-12-01" }),
    ];
    assert.deepEqual(ids(sameDay, "due-asc"), ["first", "second"]);
  });

  test("sorting copies the list and leaves stored positions alone", () => {
    const input = [
      card({ id: "b", position: 9, customerName: "Zoe" }),
      card({ id: "a", position: 3, customerName: "Amy" }),
    ];
    const sorted = sortColumnCards(input, "name-asc");
    assert.deepEqual(sorted.map((item) => item.id), ["a", "b"]);
    assert.deepEqual(input.map((item) => item.id), ["b", "a"]);
    assert.equal(input[0].position, 9);
    assert.equal(sorted[0].position, 3);
    assert.notEqual(sorted, input);
  });
});

describe("column sort storage", () => {
  function memory(initial = "") {
    const data = new Map<string, string>();
    if (initial) data.set(COLUMN_SORT_STORAGE_KEY, initial);
    return {
      getItem(key: string) {
        return data.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        data.set(key, value);
      },
    };
  }

  test("drops unknown modes, manual, and broken payloads", () => {
    assert.deepEqual(readColumnSorts(null), {});
    assert.deepEqual(readColumnSorts(memory("{")), {});
    assert.deepEqual(readColumnSorts(memory("[]")), {});
    assert.deepEqual(readColumnSorts(memory('"due-asc"')), {});
    assert.deepEqual(
      readColumnSorts(memory(JSON.stringify({ cut: "due-asc", join: "manual", fit: "time-in-list", "": "name-asc" }))),
      { cut: "due-asc" },
    );
  });

  test("round-trips one mode per list id", () => {
    const store = memory();
    writeColumnSorts(store, { cut: "name-asc", join: "manual", fit: "created-desc" });
    assert.deepEqual(readColumnSorts(store), { cut: "name-asc", fit: "created-desc" });
  });
});

describe("planMoveWithColumnSort", () => {
  const mids: Record<string, number> = { a: 10, b: 30, c: 50 };

  function midY(id: string) {
    return mids[id] ?? null;
  }

  test("a manual destination keeps the usual pointer insertion", () => {
    const cards = [drag("a", "cut", 0), drag("b", "cut", 1000), drag("c", "cut", 2000)];
    const move = { cards, activeId: "a", overId: "b", pointerY: 35, midY };
    assert.deepEqual(
      planMoveWithColumnSort({ ...move, sortFor: () => "manual" }),
      planCardMove(move),
    );
  });

  test("reordering inside a sorted list does not produce a position write", () => {
    const cards = [drag("a", "cut", 0), drag("b", "cut", 1000), drag("c", "cut", 2000)];
    const plan = planMoveWithColumnSort({
      cards,
      activeId: "a",
      overId: "c",
      pointerY: 55,
      midY,
      sortFor: (listId) => (listId === "cut" ? "name-asc" : "manual"),
    });
    assert.equal(plan, null);
  });

  test("a card moved into a sorted list is appended to the stored manual order", () => {
    const cards = [drag("a", "cut", 0), drag("b", "cut", 1000), drag("c", "join", 0), drag("d", "join", 1000)];
    const plan = planMoveWithColumnSort({
      cards,
      activeId: "d",
      overId: "a",
      pointerY: 0,
      midY: () => 100,
      sortFor: (listId) => (listId === "cut" ? "due-asc" : "manual"),
    });
    assert.ok(plan);
    assert.deepEqual(plan.groups[0], { listId: "cut", cardIds: ["a", "b", "d"] });
    assert.deepEqual(plan.groups[1], { listId: "join", cardIds: ["c"] });
    assert.equal(plan.index, 2);
  });

  test("an empty sorted list still accepts the moved card", () => {
    const cards = [drag("a", "cut", 0), drag("b", "cut", 1000)];
    const plan = planMoveWithColumnSort({
      cards,
      activeId: "a",
      overId: "list:fit",
      pointerY: 10,
      midY,
      sortFor: () => "created-desc",
    });
    assert.ok(plan);
    assert.deepEqual(plan.groups[0], { listId: "fit", cardIds: ["a"] });
    assert.deepEqual(plan.groups[1], { listId: "cut", cardIds: ["b"] });
  });
});
