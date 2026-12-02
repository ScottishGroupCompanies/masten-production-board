import { parseKind, parseStatus } from "@/data/board-schema";
import { codeKey } from "./stock";

export type LooseMaterial = {
  kind: string;
  itemCode: string;
  vendor?: string;
  stockStatus?: string;
  shopStatus?: string;
  description?: string;
};

export type LooseFillet =
  | string
  | {
      kind?: string;
      itemCode?: string;
      code?: string;
      vendor?: string;
      stockStatus?: string;
      shopStatus?: string;
      description?: string;
    };

const FILLET_FIELD = /^(fillets?|fillet\(s\))$/i;

export function isFilletFieldName(name: string): boolean {
  return FILLET_FIELD.test(name.trim());
}

export function isFilletKind(kind: string): boolean {
  return parseKind(kind) === "fillet";
}

function asFilletLine(entry: LooseFillet): LooseMaterial | null {
  if (typeof entry === "string") {
    const itemCode = entry.trim();
    return itemCode ? { kind: "fillet", itemCode } : null;
  }
  const itemCode = (entry.itemCode ?? entry.code ?? "").trim();
  if (!itemCode) return null;
  return {
    kind: "fillet",
    itemCode,
    vendor: entry.vendor,
    stockStatus: entry.stockStatus,
    shopStatus: entry.shopStatus,
    description: entry.description,
  };
}

/** Turn a separate fillets payload into material rows. Strings are item codes. */
export function filletsToMaterials(fillets: LooseFillet | LooseFillet[] | undefined | null): LooseMaterial[] {
  if (fillets == null) return [];
  const list = Array.isArray(fillets) ? fillets : [fillets];
  return list.map(asFilletLine).filter((line): line is LooseMaterial => Boolean(line));
}

/**
 * Fillets sent beside the materials list become Fillet rows.
 * A Fillet(s) custom field is the same thing: its value is a status, or an item code when it is not a status.
 * An item code already on a Fillet row is not added twice.
 */
export function foldFilletInputs(
  materials: LooseMaterial[] | undefined,
  fillets: LooseFillet | LooseFillet[] | undefined | null,
  customFields: Record<string, string> | undefined,
): { materials: LooseMaterial[] | undefined; customFields: Record<string, string> | undefined } {
  const lines = (materials ?? []).map((line) => (isFilletKind(line.kind) ? { ...line, kind: "fillet" } : line));
  const extra = filletsToMaterials(fillets);
  const fields = customFields ? { ...customFields } : undefined;
  let shopStatus: string | undefined;
  let fieldCode: string | undefined;
  if (fields) {
    for (const name of Object.keys(fields)) {
      if (!isFilletFieldName(name)) continue;
      const value = fields[name]?.trim() ?? "";
      delete fields[name];
      if (!value) continue;
      if (parseStatus(value)) shopStatus = shopStatus ?? value;
      else fieldCode = fieldCode ?? value;
    }
  }
  if (fieldCode) extra.push({ kind: "fillet", itemCode: fieldCode, shopStatus });
  const seen = new Set(lines.filter((line) => line.kind === "fillet").map((line) => codeKey(line.itemCode)));
  for (const line of extra) {
    const key = codeKey(line.itemCode);
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  if (shopStatus && !lines.some((line) => line.kind === "fillet")) {
    lines.push({ kind: "fillet", itemCode: "Unspecified", shopStatus });
  } else if (shopStatus) {
    for (const line of lines) {
      if (line.kind === "fillet" && !line.stockStatus && !line.shopStatus) line.shopStatus = shopStatus;
    }
  }
  const hadInput = materials !== undefined || fillets != null || Boolean(fieldCode || shopStatus);
  return {
    materials: hadInput ? lines : materials,
    customFields: fields,
  };
}
