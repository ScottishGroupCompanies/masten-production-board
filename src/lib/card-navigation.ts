/**
 * How a card is opened and how the shop gets back to the main board.
 *
 * The in-app control always replaces the current entry with `/`. It does not
 * walk the history stack, so it cannot land on a previous card or another site.
 *
 * Browser Back should close the card onto the main board:
 * - Opening a card from the board pushes one `/?card=` entry. Back returns to `/`.
 * - Moving from one card to another replaces that entry, so Back does not reopen the previous card.
 * - A deep link already is the card. The current entry is rewritten to `/` and the card is pushed
 *   in front of it, without asking Next to navigate in between. The first Back stays on the board.
 *   The entry behind that board entry (Clients, To order, or the previous site) is left as it was.
 */

export const MAIN_BOARD_HREF = "/";
export const CARD_NAV_MARKER = "mastenCardNav";

/** Next stores the rendered route here. Kept in sync when a history entry is rewritten in place. */
const NEXT_HISTORY_TREE = "__PRIVATE_NEXTJS_INTERNALS_TREE";

export type CardNavMarker = { kind: "board" } | { kind: "card"; cardId: string };

export type HistoryStep = {
  op: "push" | "replace";
  url: string;
  marker: CardNavMarker;
  /**
   * True when Next should follow the URL change.
   * False inserts an entry without a navigation, so a deep link can sit in front of the board.
   */
  sync: boolean;
};

export type BrowserBackDecision =
  | { action: "leave" }
  | { action: "close-card" }
  | { action: "open-card"; cardId: string }
  | { action: "replace-board" };

const CARD_PATH = /^\/cards\/[^/]+$/;

export function cardBackHref(): string {
  return MAIN_BOARD_HREF;
}

/** The card control. `replace` navigates to the board. It is not a history walk. */
export function cardBackLink(): { href: "/"; replace: true } {
  return { href: MAIN_BOARD_HREF, replace: true };
}

export function boardCardHref(cardId: string): string {
  return `/?card=${encodeURIComponent(cardId)}`;
}

export function isCardPath(pathname: string): boolean {
  return CARD_PATH.test(pathname);
}

export function cardIdFromSearch(search: string): string | null {
  const query = search.startsWith("?") ? search.slice(1) : search;
  const id = new URLSearchParams(query).get("card");
  if (!id) return null;
  const trimmed = id.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isCardLocation(pathname: string, search: string): boolean {
  return isCardPath(pathname) || cardIdFromSearch(search) !== null;
}

export function readMarker(state: unknown): CardNavMarker | null {
  if (!state || typeof state !== "object" || !(CARD_NAV_MARKER in state)) return null;
  const value = (state as Record<string, unknown>)[CARD_NAV_MARKER];
  if (!value || typeof value !== "object") return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "board") return { kind: "board" };
  if (kind === "card" && typeof (value as { cardId?: unknown }).cardId === "string") {
    const cardId = (value as { cardId: string }).cardId.trim();
    if (cardId) return { kind: "card", cardId };
  }
  return null;
}

export function planOpenCard(input: {
  pathname: string;
  search: string;
  historyState: unknown;
  cardId: string;
}): HistoryStep[] {
  const cardId = input.cardId.trim();
  if (!cardId) return [];
  const marker = readMarker(input.historyState);
  const nextUrl = isCardPath(input.pathname) ? currentHref(input.pathname, input.search) : boardCardHref(cardId);

  if (marker?.kind === "card") {
    if (marker.cardId === cardId && cardIdFromSearch(input.search) === cardId && !isCardPath(input.pathname)) return [];
    if (marker.cardId === cardId && isCardPath(input.pathname)) return [];
    return [{ op: "replace", url: nextUrl, marker: { kind: "card", cardId }, sync: true }];
  }

  if (!isCardLocation(input.pathname, input.search)) {
    return [{ op: "push", url: boardCardHref(cardId), marker: { kind: "card", cardId }, sync: true }];
  }

  return [
    { op: "replace", url: MAIN_BOARD_HREF, marker: { kind: "board" }, sync: false },
    { op: "push", url: nextUrl, marker: { kind: "card", cardId }, sync: false },
  ];
}

/** Steps for the in-app control. Empty when the address bar is already the main board. */
export function planInAppBack(pathname: string, search: string): HistoryStep[] {
  if (!isCardLocation(pathname, search)) return [];
  return [{ op: "replace", url: MAIN_BOARD_HREF, marker: { kind: "board" }, sync: true }];
}

export function planBrowserBack(input: {
  pathname: string;
  search: string;
  openCardId: string | null;
}): BrowserBackDecision {
  if (input.pathname !== "/") return { action: "leave" };
  const cardId = cardIdFromSearch(input.search);
  if (!cardId) return { action: "close-card" };
  if (input.openCardId && input.openCardId !== cardId) return { action: "replace-board" };
  return { action: "open-card", cardId };
}

export type CardHistoryApi = {
  readonly state: unknown;
  pushState: (state: unknown, url: string) => void;
  replaceState: (state: unknown, url: string) => void;
};

export function historyStateForStep(current: unknown, step: HistoryStep): unknown {
  if (step.sync) return { [CARD_NAV_MARKER]: step.marker };
  const base = current && typeof current === "object" ? { ...(current as Record<string, unknown>) } : {};
  const internals = base[NEXT_HISTORY_TREE];
  const next: Record<string, unknown> = {
    ...base,
    __NA: true,
    [CARD_NAV_MARKER]: step.marker,
  };
  if (internals && typeof internals === "object") {
    next[NEXT_HISTORY_TREE] = {
      ...(internals as Record<string, unknown>),
      renderedSearch: searchFromUrl(step.url),
    };
  }
  return next;
}

export function applyCardHistorySteps(history: CardHistoryApi, steps: HistoryStep[]) {
  for (const step of steps) {
    const state = historyStateForStep(history.state, step);
    if (step.op === "push") history.pushState(state, step.url);
    else history.replaceState(state, step.url);
  }
}

/** The live history object. Writes go through `window.history` so Next can follow a synced change. */
export function browserHistory(): CardHistoryApi | null {
  if (typeof window === "undefined") return null;
  const history = window.history;
  return {
    get state() {
      return history.state;
    },
    pushState(state, url) {
      history.pushState(state, "", url);
    },
    replaceState(state, url) {
      history.replaceState(state, "", url);
    },
  };
}

function currentHref(pathname: string, search: string): string {
  if (!search) return pathname;
  return `${pathname}${search.startsWith("?") ? search : `?${search}`}`;
}

function searchFromUrl(url: string): string {
  const index = url.indexOf("?");
  return index === -1 ? "" : url.slice(index);
}
