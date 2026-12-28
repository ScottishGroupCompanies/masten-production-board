import { parseKind } from "@/data/board-schema";
import { MAT_KINDS, codeKey } from "./stock";
import { vendorMatchKey } from "./vendor-aliases";

/** Mats and fillets the shop pulls from stored stock. Frames, glass, and foam stay off this list. */
export function isPullableKind(kind: string): boolean {
  const parsed = parseKind(kind) ?? kind;
  return MAT_KINDS.has(parsed as "top_mat") || parsed === "fillet";
}

/** Stable key so a pull mark survives intake rewriting material line ids. */
export function pullItemKey(itemCode: string): string {
  return codeKey(itemCode);
}

export function pullRecordKey(cardId: string, kind: string, itemCode: string): string {
  const parsed = parseKind(kind) ?? kind;
  return `${cardId}\n${parsed}\n${pullItemKey(itemCode)}`;
}

export function sortInStockLines<T extends { pulled: boolean; vendor: string; dueDate: string | null; itemCode: string }>(
  lines: T[],
): T[] {
  return [...lines].sort((a, b) => {
    if (a.pulled !== b.pulled) return a.pulled ? 1 : -1;
    const vendor = vendorMatchKey(a.vendor).localeCompare(vendorMatchKey(b.vendor)) || a.vendor.localeCompare(b.vendor);
    if (vendor) return vendor;
    const due = (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99");
    if (due) return due;
    return a.itemCode.localeCompare(b.itemCode);
  });
}

export function unpulledCount(lines: { pulled: boolean }[]): number {
  return lines.filter((line) => !line.pulled).length;
}
