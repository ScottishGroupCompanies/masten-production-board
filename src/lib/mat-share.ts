import { MAT_KINDS } from "./stock";
import { sameMatCode, type MatUseRow } from "./mat-in-use";
import type { MaterialKind } from "@/data/board-schema";

export const SB_MAT_NOTE =
  "SB Mat charge on this order: needs extra mat to line the shadowbox walls, more than the order dimensions show.";

export function isMatKind(kind: string): boolean {
  return MAT_KINDS.has(kind as MaterialKind);
}

export function textMentionsSbMat(...parts: Array<string | null | undefined>): boolean {
  return parts.some((part) => Boolean(part && (/\bSB\s*Mat\b/i.test(part) || /shadow\s*box\s*mat/i.test(part) || /shadowbox\s*mat/i.test(part))));
}

export function cardHasSbMat(input: {
  sbMat?: boolean | number | null;
  artDescription?: string | null;
  workingNotes?: string | null;
  sharedMats?: string | null;
  notes?: string[];
}): boolean {
  if (input.sbMat === true || Number(input.sbMat) === 1) return true;
  return textMentionsSbMat(input.artDescription, input.workingNotes, input.sharedMats, ...(input.notes ?? []));
}

export function shareMatNote(
  itemCode: string,
  current: { cardId?: string | null; workOrderNumber?: string | null },
  rows: MatUseRow[],
): string | null {
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const row of rows) {
    if (!isMatKind(row.kind)) continue;
    if (!sameMatCode(itemCode, row.itemCode)) continue;
    if (current.cardId && row.cardId === current.cardId) continue;
    const workOrder = row.workOrderNumber?.trim() ?? "";
    if (current.workOrderNumber && workOrder && workOrder === current.workOrderNumber.trim()) continue;
    const key = workOrder || row.cardId;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = workOrder ? `W.O. ${workOrder}` : "another order";
    matches.push(`${label} (${row.customerName})`);
  }
  if (!matches.length) return null;
  return `You might be able to share this mat with ${matches.join(", ")}`;
}

export function sbMatNoteForCard(hasCharge: boolean): string | null {
  return hasCharge ? SB_MAT_NOTE : null;
}
