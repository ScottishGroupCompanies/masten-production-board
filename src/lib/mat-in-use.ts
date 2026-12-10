import { DONE_LIST_NAMES, UTILITY_LIST_NAMES, kindLabel, statusLabel, type MaterialKind } from "@/data/board-schema";
import { isActiveWorkOrder } from "./board-lists";
import { CardError } from "./board-types";
import { MAT_KINDS, codeKey, orderSizeFor } from "./stock";

/** Intake emails ask about the mats on a new order, not the whole catalog. */
export const MAX_MAT_CODES = 500;

export type MatUseRow = {
  kind: string;
  itemCode: string;
  stockStatus: string;
  cardId: string;
  customerName: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  finishedSize: string;
  listName: string;
  listKind: string;
  archived: boolean;
};

/**
 * Mat code used for comparison. Case, spaces, and hyphens are ignored.
 * One trailing D is the discontinued variant of the same mat (C9631D and C9631).
 */
export function matBaseCode(value: string): string {
  const key = codeKey(value.trim());
  if (key.length > 1 && key.endsWith("D")) return key.slice(0, -1);
  return key;
}

export function sameMatCode(left: string, right: string): boolean {
  const base = matBaseCode(left);
  return base.length > 0 && base === matBaseCode(right);
}

function isMatKind(kind: string): boolean {
  return MAT_KINDS.has(kind as MaterialKind);
}

export function activeWorkOrderRule() {
  return {
    includedListKind: "production" as const,
    excludesArchived: true,
    doneLists: [...DONE_LIST_NAMES],
    utilityLists: [...UTILITY_LIST_NAMES],
    summary:
      "A work order is active when the card is not archived and its list kind is production. " +
      `Done lists (${DONE_LIST_NAMES.join(", ")}) are out even when the card was never archived. ` +
      "A card with the archived flag set is out on every list. " +
      `Utility lists (${UTILITY_LIST_NAMES.join(", ")}) are not work orders.`,
  };
}

/**
 * `codes` may be repeated or comma-separated. The returned spellings are the
 * caller's, trimmed, with case-insensitive duplicates removed. C9631 and
 * C9631D stay separate so each asked code is answered on its own.
 */
export function parseMatCodeQuery(params: URLSearchParams): string[] {
  const raw = params.getAll("codes");
  if (!raw.length) throw new CardError("Provide codes, for example ?codes=C9631,B8471.");
  const codes: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    for (const piece of value.split(",")) {
      const code = piece.trim();
      if (!code) continue;
      const dedupe = code.toUpperCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      codes.push(code);
    }
  }
  if (!codes.length) throw new CardError("Provide codes, for example ?codes=C9631,B8471.");
  if (codes.length > MAX_MAT_CODES) throw new CardError(`Send at most ${MAX_MAT_CODES} mat codes.`);
  return codes;
}

export function matsInUse(codes: string[], rows: MatUseRow[]) {
  return {
    activeRule: activeWorkOrderRule(),
    codes: codes.map((code) => {
      const cards: {
        cardId: string;
        workOrderNumber: string | null;
        invoiceNumber: string | null;
        customerName: string;
        list: string;
        listKind: string;
        finishedSize: string;
        pieceIndex: number | null;
        pieceCount: number | null;
        materials: {
          itemCode: string;
          kind: string;
          kindLabel: string;
          status: string;
          statusId: string;
          size: string;
        }[];
      }[] = [];
      const byCard = new Map<string, (typeof cards)[number]>();
      for (const row of rows) {
        if (!isActiveWorkOrder(row.listKind, row.archived)) continue;
        if (!isMatKind(row.kind)) continue;
        if (!sameMatCode(code, row.itemCode)) continue;
        let card = byCard.get(row.cardId);
        if (!card) {
          card = {
            cardId: row.cardId,
            workOrderNumber: row.workOrderNumber,
            invoiceNumber: row.invoiceNumber,
            customerName: row.customerName,
            list: row.listName,
            listKind: row.listKind,
            finishedSize: row.finishedSize,
            pieceIndex: row.pieceIndex,
            pieceCount: row.pieceCount,
            materials: [],
          };
          byCard.set(row.cardId, card);
          cards.push(card);
        }
        card.materials.push({
          itemCode: row.itemCode,
          kind: row.kind,
          kindLabel: kindLabel(row.kind),
          status: statusLabel(row.stockStatus),
          statusId: row.stockStatus,
          size: orderSizeFor(row.kind, row.finishedSize),
        });
      }
      return { code, baseCode: matBaseCode(code), inUse: cards.length > 0, cards };
    }),
  };
}
