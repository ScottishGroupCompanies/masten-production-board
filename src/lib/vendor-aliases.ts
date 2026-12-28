/**
 * Vendor grouping only. Stored vendor text is left as entered.
 * AMPF and AMPF Molding are the same supplier.
 */
export const VENDOR_ALIASES: Record<string, string> = {
  ampf: "AMPF Molding",
};

export const KNOWN_VENDORS = [
  "Larson",
  "Crescent",
  "Bainbridge",
  "Artique",
  "CDNV",
  "DC",
  "AMPF Molding",
] as const;

const SUFFIXES = [
  "mouldings",
  "moldings",
  "moulding",
  "molding",
  "framing",
  "frames",
  "supply",
  "company",
  "corp",
  "inc",
  "llc",
  "co",
];

/** Case, punctuation, extra spaces, and generic suffixes do not change the group. */
export function vendorMatchKey(vendor: string): string {
  let text = vendor
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  let changed = true;
  while (changed && text) {
    changed = false;
    for (const suffix of SUFFIXES) {
      if (text === suffix) break;
      if (text.endsWith(` ${suffix}`)) {
        text = text.slice(0, -(suffix.length + 1)).trim();
        changed = true;
        break;
      }
    }
  }
  return text.replace(/\s+/g, "");
}

export function canonicalVendorName(vendor: string, spellings: string[] = []): string {
  const trimmed = vendor.trim();
  const key = vendorMatchKey(trimmed);
  if (!key) return trimmed || "Unassigned vendor";
  if (VENDOR_ALIASES[key]) return VENDOR_ALIASES[key];
  const group = [trimmed, ...spellings]
    .map((item) => item.trim())
    .filter((item) => item && vendorMatchKey(item) === key);
  const counts = new Map<string, number>();
  for (const item of group) counts.set(item, (counts.get(item) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    if (b[0].length !== a[0].length) return b[0].length - a[0].length;
    const aCaps = /[A-Z]/.test(a[0]) ? 0 : 1;
    const bCaps = /[A-Z]/.test(b[0]) ? 0 : 1;
    if (aCaps !== bCaps) return aCaps - bCaps;
    return a[0].localeCompare(b[0]);
  })[0]?.[0] ?? trimmed;
}

export function vendorSuggestions(spellings: string[]): string[] {
  const names = new Set<string>(KNOWN_VENDORS);
  const byKey = new Map<string, string[]>();
  for (const spelling of spellings) {
    const key = vendorMatchKey(spelling);
    if (!key) continue;
    const bucket = byKey.get(key) ?? [];
    bucket.push(spelling);
    byKey.set(key, bucket);
  }
  for (const [key, group] of byKey) {
    names.add(VENDOR_ALIASES[key] ?? canonicalVendorName(group[0] ?? "", group));
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
