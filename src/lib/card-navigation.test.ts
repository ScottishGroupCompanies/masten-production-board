import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  applyCardHistorySteps,
  boardCardHref,
  cardBackHref,
  cardBackLink,
  cardIdFromSearch,
  historyStateForStep,
  isCardLocation,
  planBrowserBack,
  planInAppBack,
  planOpenCard,
  readMarker,
  type CardHistoryApi,
  type HistoryStep,
} from "./card-navigation";

type Entry = { url: string; state: unknown };

function createHistory(entries: Entry[]): CardHistoryApi & { url: string; stack: Entry[]; index: () => number; back: () => void } {
  const stack = entries.map((entry) => ({ url: entry.url, state: entry.state }));
  let index = stack.length - 1;
  return {
    stack,
    index: () => index,
    get url() {
      return stack[index]?.url ?? "";
    },
    get state() {
      return stack[index]?.state;
    },
    pushState(state, url) {
      stack.splice(index + 1);
      stack.push({ url, state });
      index = stack.length - 1;
    },
    replaceState(state, url) {
      stack[index] = { url, state };
    },
    back() {
      if (index > 0) index -= 1;
    },
  };
}

function split(url: string): { pathname: string; search: string } {
  const parsed = new URL(url, "https://board.mastenonline.com");
  return { pathname: parsed.pathname, search: parsed.search };
}

function openCard(history: ReturnType<typeof createHistory>, cardId: string) {
  const { pathname, search } = split(history.url);
  const steps = planOpenCard({ pathname, search, historyState: history.state, cardId });
  applyCardHistorySteps(history, steps);
  return steps;
}

const nextState = {
  __NA: true,
  __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ["board"], renderedSearch: "" },
};

describe("card back control", () => {
  test("always names the main board and replaces, instead of walking history", () => {
    const link = cardBackLink();
    assert.deepEqual(link, { href: "/", replace: true });
    assert.equal(cardBackHref(), "/");
    assert.equal(Object.hasOwn(link, "back"), false);
  });

  test("in-app back from a card replaces that entry with the board", () => {
    const history = createHistory([
      { url: "https://example.com/mail", state: null },
      { url: "/", state: nextState },
      { url: "/?card=alpha", state: { ...nextState, mastenCardNav: { kind: "card", cardId: "alpha" } } },
    ]);
    const steps = planInAppBack("/", "?card=alpha");
    assert.deepEqual(
      steps.map((step) => step.op),
      ["replace"],
    );
    applyCardHistorySteps(history, steps);
    assert.equal(history.url, "/");
    assert.equal(history.index(), 2);
    history.back();
    assert.equal(history.url, "/");
    history.back();
    assert.equal(history.url, "https://example.com/mail");
  });

  test("in-app back does nothing when the board is already showing", () => {
    assert.deepEqual(planInAppBack("/", ""), []);
    assert.deepEqual(planInAppBack("/clients", ""), []);
    assert.deepEqual(planInAppBack("/to-order", ""), []);
  });
});

describe("opening a card", () => {
  test("from the board pushes one entry so browser Back returns to the board", () => {
    const history = createHistory([
      { url: "/clients", state: null },
      { url: "/", state: nextState },
    ]);
    const steps = openCard(history, "alpha");
    assert.deepEqual(steps.map((step) => [step.op, step.sync, step.url]), [["push", true, "/?card=alpha"]]);
    assert.equal(history.url, "/?card=alpha");
    history.back();
    assert.equal(history.url, "/");
    history.back();
    assert.equal(history.url, "/clients");
  });

  test("jumping to another card replaces the entry so Back does not reopen the previous card", () => {
    const history = createHistory([{ url: "/", state: nextState }]);
    openCard(history, "alpha");
    const steps = openCard(history, "beta");
    assert.deepEqual(steps.map((step) => [step.op, step.sync, step.url]), [["replace", true, "/?card=beta"]]);
    assert.equal(history.url, "/?card=beta");
    assert.equal(history.stack.some((entry) => entry.url.includes("alpha")), false);
    history.back();
    assert.equal(history.url, "/");
  });

  test("a deep link puts the main board directly behind the card", () => {
    const history = createHistory([
      { url: "https://example.com/search", state: null },
      {
        url: "/?card=alpha",
        state: {
          __NA: true,
          __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ["board"], renderedSearch: "?card=alpha" },
        },
      },
    ]);
    const steps = openCard(history, "alpha");
    assert.deepEqual(
      steps.map((step) => [step.op, step.sync, step.url]),
      [
        ["replace", false, "/"],
        ["push", false, "/?card=alpha"],
      ],
    );
    assert.equal(history.url, "/?card=alpha");
    const boardEntry = history.stack[1];
    assert.equal(boardEntry?.url, "/");
    assert.deepEqual(readMarker(boardEntry?.state), { kind: "board" });
    const tree = (boardEntry?.state as { __PRIVATE_NEXTJS_INTERNALS_TREE?: { renderedSearch?: string } }).__PRIVATE_NEXTJS_INTERNALS_TREE;
    assert.equal(tree?.renderedSearch, "");
    history.back();
    assert.equal(history.url, "/");
    history.back();
    assert.equal(history.url, "https://example.com/search");
  });

  test("a card page deep link keeps that card URL in front of the board", () => {
    const history = createHistory([{ url: "/cards/alpha", state: nextState }]);
    const steps = openCard(history, "alpha");
    assert.equal(steps[0]?.url, "/");
    assert.equal(steps[1]?.url, "/cards/alpha");
    assert.equal(steps.every((step) => step.sync === false), true);
    history.back();
    assert.equal(history.url, "/");
  });

  test("opening the same card again does not add another history entry", () => {
    const history = createHistory([{ url: "/", state: nextState }]);
    openCard(history, "alpha");
    const again = openCard(history, "alpha");
    assert.deepEqual(again, []);
    assert.equal(history.stack.length, 2);
  });

  test("an empty id does not write history", () => {
    assert.deepEqual(planOpenCard({ pathname: "/", search: "", historyState: null, cardId: "  " }), []);
  });

  test("every planned write is a push or a replace", () => {
    const cases: HistoryStep[][] = [
      planOpenCard({ pathname: "/", search: "", historyState: null, cardId: "alpha" }),
      planOpenCard({ pathname: "/", search: "?card=alpha", historyState: null, cardId: "alpha" }),
      planOpenCard({
        pathname: "/",
        search: "?card=alpha",
        historyState: { mastenCardNav: { kind: "card", cardId: "alpha" } },
        cardId: "beta",
      }),
      planInAppBack("/cards/alpha", ""),
      planInAppBack("/", "?card=alpha"),
    ];
    for (const steps of cases) {
      for (const step of steps) assert.ok(step.op === "push" || step.op === "replace");
    }
  });
});

describe("browser Back while a card is open", () => {
  test("a board URL closes the card and leaves other pages alone", () => {
    assert.deepEqual(planBrowserBack({ pathname: "/", search: "", openCardId: "alpha" }), { action: "close-card" });
    assert.deepEqual(planBrowserBack({ pathname: "/clients", search: "", openCardId: "alpha" }), { action: "leave" });
    assert.deepEqual(planBrowserBack({ pathname: "/to-order", search: "", openCardId: null }), { action: "leave" });
    assert.deepEqual(planBrowserBack({ pathname: "/cards/alpha", search: "", openCardId: "alpha" }), { action: "leave" });
  });

  test("landing on a different card replaces through to the board", () => {
    assert.deepEqual(planBrowserBack({ pathname: "/", search: "?card=beta", openCardId: "alpha" }), { action: "replace-board" });
  });

  test("forward onto the open card, or the same card, shows that card", () => {
    assert.deepEqual(planBrowserBack({ pathname: "/", search: "?card=alpha", openCardId: null }), {
      action: "open-card",
      cardId: "alpha",
    });
    assert.deepEqual(planBrowserBack({ pathname: "/", search: "?card=alpha", openCardId: "alpha" }), {
      action: "open-card",
      cardId: "alpha",
    });
  });
});

describe("card locations", () => {
  test("recognises the board query and the card route, not the rest of the app", () => {
    assert.equal(isCardLocation("/", "?card=alpha"), true);
    assert.equal(isCardLocation("/cards/alpha", ""), true);
    assert.equal(isCardLocation("/", ""), false);
    assert.equal(isCardLocation("/clients", ""), false);
    assert.equal(isCardLocation("/to-order", ""), false);
    assert.equal(isCardLocation("/users", ""), false);
    assert.equal(cardIdFromSearch("?card=%20"), null);
    assert.equal(cardIdFromSearch("card=alpha"), "alpha");
    assert.equal(boardCardHref("a b"), "/?card=a%20b");
  });

  test("a synced write carries only the marker so Next can follow it", () => {
    const step = planOpenCard({ pathname: "/", search: "", historyState: nextState, cardId: "alpha" })[0];
    assert.ok(step);
    assert.deepEqual(historyStateForStep(nextState, step), { mastenCardNav: { kind: "card", cardId: "alpha" } });
  });

  test("reads a board or card marker and ignores anything else", () => {
    assert.deepEqual(readMarker({ mastenCardNav: { kind: "board" } }), { kind: "board" });
    assert.deepEqual(readMarker({ mastenCardNav: { kind: "card", cardId: " alpha " } }), { kind: "card", cardId: "alpha" });
    assert.equal(readMarker(null), null);
    assert.equal(readMarker({ mastenCardNav: { kind: "card", cardId: "" } }), null);
    assert.equal(readMarker({ other: true }), null);
  });
});
