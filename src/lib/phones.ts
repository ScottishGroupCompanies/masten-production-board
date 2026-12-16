import { phoneDigits } from "./contact";

export type PhoneFields = {
  cell: string;
  home: string;
  work: string;
};

export type PhoneWrite = PhoneFields & {
  /** The single number kept on the card title. */
  phone: string;
};

export type LabeledPhoneInput = {
  label?: string;
  number?: string;
  phone?: string;
};

const LABEL_KIND: Record<string, keyof PhoneFields> = {
  cell: "cell",
  mobile: "cell",
  "cell phone": "cell",
  cellphone: "cell",
  home: "home",
  "home phone": "home",
  work: "work",
  "work phone": "work",
  office: "work",
  business: "work",
};

export function samePhoneNumber(left: string, right: string): boolean {
  const a = phoneDigits(left);
  const b = phoneDigits(right);
  if (a.length < 7 || b.length < 7) return false;
  return a === b || a.endsWith(b) || b.endsWith(a);
}

/** Lifesaver labels such as Cell, Home, and Work. Unknown labels are ignored. */
export function phoneKindFromLabel(label: string): keyof PhoneFields | null {
  const key = label.trim().toLowerCase().replace(/[:.]+$/g, "").replace(/\s+/g, " ");
  return LABEL_KIND[key] ?? null;
}

/**
 * Cell, Home, and Work from an intake payload or the card form.
 * A field that is omitted stays unchanged. A field that is present, including "", is written.
 * `phones` entries apply only the labels they name.
 */
export function resolveStoredPhones(
  input: {
    phone?: string;
    phoneCell?: string;
    phoneHome?: string;
    phoneWork?: string;
    phones?: LabeledPhoneInput[];
  },
  existing?: PhoneWrite,
): PhoneWrite {
  let cell = existing?.cell ?? "";
  let home = existing?.home ?? "";
  let work = existing?.work ?? "";
  const apply = (kind: keyof PhoneFields, value: string) => {
    if (kind === "cell") cell = value;
    else if (kind === "home") home = value;
    else work = value;
  };
  for (const entry of input.phones ?? []) {
    const kind = phoneKindFromLabel(entry.label ?? "");
    if (!kind) continue;
    apply(kind, (entry.number ?? entry.phone ?? "").trim());
  }
  if (input.phoneCell !== undefined) cell = input.phoneCell.trim();
  if (input.phoneHome !== undefined) home = input.phoneHome.trim();
  if (input.phoneWork !== undefined) work = input.phoneWork.trim();

  let phone: string;
  if (input.phone !== undefined) phone = input.phone.trim();
  else if (existing?.phone.trim()) phone = existing.phone;
  else phone = cell || home || work;
  return { phone, cell, home, work };
}

function labelsIn(text: string): (keyof PhoneFields)[] {
  const found = new Set<keyof PhoneFields>();
  for (const match of text.toLowerCase().matchAll(/\b(cell|mobile|cellphone|home|work|office|business)\b/g)) {
    const kind = phoneKindFromLabel(match[1] ?? "");
    if (kind) found.add(kind);
  }
  return [...found];
}

/**
 * Which labeled field an explicit note assigns to this number.
 * A bare number, or two different labels, is not assigned.
 */
export function explicitPhoneKind(additional: string, phone: string): keyof PhoneFields | null {
  const chunks = additional.split(/[\n,;|]+/).map((part) => part.trim()).filter(Boolean);
  const fromNumber = new Set<keyof PhoneFields>();
  let sawNumber = false;
  for (const chunk of chunks) {
    if (!samePhoneNumber(chunk, phone)) continue;
    sawNumber = true;
    const kinds = labelsIn(chunk);
    if (kinds.length !== 1) return null;
    fromNumber.add(kinds[0]);
  }
  if (fromNumber.size === 1) return [...fromNumber][0];
  if (fromNumber.size > 1 || sawNumber) return null;
  const words = additional.toLowerCase().replace(/[^a-z]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const kinds = words.flatMap((word) => {
    const kind = phoneKindFromLabel(word);
    return kind ? [kind] : [];
  });
  const other = words.filter((word) => !phoneKindFromLabel(word) && word !== "phone");
  if (other.length) return null;
  const unique = new Set(kinds);
  return unique.size === 1 ? [...unique][0] : null;
}

/**
 * Read-time Cell, Home, and Work. Fills an empty field only when the note
 * names that field for the old title number. Does not write the database.
 */
export function displayPhoneFields(input: PhoneWrite & { additional?: string }): PhoneFields {
  const fields: PhoneFields = { cell: input.cell, home: input.home, work: input.work };
  const saved = unmatchedSavedPhone(input.phone, fields);
  if (!saved) return fields;
  const kind = explicitPhoneKind(input.additional ?? "", saved);
  if (!kind || fields[kind].trim()) return fields;
  return { ...fields, [kind]: saved };
}

/** Legacy title number that is not already stored as Cell, Home, or Work. */
export function unmatchedSavedPhone(phone: string, labeled: PhoneFields): string {
  const value = phone.trim();
  if (!value) return "";
  if ([labeled.cell, labeled.home, labeled.work].some((item) => samePhoneNumber(item, value))) return "";
  return value;
}
