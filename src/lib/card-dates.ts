import { CardError } from "./board-types";

/**
 * A date the shop stores as `YYYY-MM-DD`.
 * `null` means the field was cleared. `undefined` means the entry is still incomplete
 * and must not be written.
 */
export function committedShopDate(value: string, badInput: boolean): string | null | undefined {
  if (badInput) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isCalendarDate(trimmed)) return undefined;
  return trimmed;
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

/** Persist a committed date. Throws when the text is not a real calendar day. */
export function storedShopDate(value: string | null): string | null {
  if (value == null) return null;
  const committed = committedShopDate(value, false);
  if (committed === undefined) throw new CardError("Enter a real date as YYYY-MM-DD.");
  return committed;
}
