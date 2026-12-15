export type ClientSourceCard = {
  id: string;
  customerName: string;
  phone: string;
  phoneCell?: string;
  phoneHome?: string;
  phoneWork?: string;
  email: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  artDescription: string;
  workingNotes: string;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
  listName: string;
  archived: boolean;
  historical: boolean;
};

export type ClientOrder = {
  id: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  dueDate: string | null;
  listName: string;
  archived: boolean;
  historical: boolean;
};

export type ClientEntry = {
  key: string;
  name: string;
  phone: string;
  phones: string[];
  email: string;
  emails: string[];
  note: string;
  orders: ClientOrder[];
};

const MASTER_LIST = "Master Customer List";

/** Case- and punctuation-insensitive customer name, used to collapse one client. */
export function normalizeCustomerName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function isDirectoryStub(card: ClientSourceCard): boolean {
  return card.listName === MASTER_LIST && !card.workOrderNumber?.trim();
}

function uniqueText(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function uniquePhones(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const digits = value.replace(/\D/g, "");
    const key = digits.length >= 7 ? digits : value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function byNewest(a: ClientSourceCard, b: ClientSourceCard): number {
  const created = b.createdAt.localeCompare(a.createdAt);
  if (created !== 0) return created;
  return (b.workOrderNumber ?? "").localeCompare(a.workOrderNumber ?? "", "en", { numeric: true });
}

function toOrder(card: ClientSourceCard): ClientOrder {
  const description = card.artDescription.trim() || card.workingNotes.trim();
  return {
    id: card.id,
    workOrderNumber: card.workOrderNumber,
    invoiceNumber: card.invoiceNumber,
    pieceIndex: card.pieceIndex,
    pieceCount: card.pieceCount,
    size: card.size,
    description,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    dueDate: card.dueDate,
    listName: card.listName,
    archived: card.archived,
    historical: card.historical,
  };
}

/** One client per normalized name. Orders are newest first. Directory stubs contribute contact info only. */
export function groupClients(cards: ClientSourceCard[]): ClientEntry[] {
  const groups = new Map<string, ClientSourceCard[]>();
  for (const card of cards) {
    const key = normalizeCustomerName(card.customerName);
    if (!key) continue;
    const bucket = groups.get(key) ?? [];
    bucket.push(card);
    groups.set(key, bucket);
  }
  const clients: ClientEntry[] = [];
  for (const [key, rows] of groups) {
    const recent = [...rows].sort(byNewest);
    const phones = uniquePhones(
      recent.flatMap((row) => [row.phone, row.phoneCell ?? "", row.phoneHome ?? "", row.phoneWork ?? ""].map((item) => item.trim()).filter(Boolean)),
    );
    const emails = uniqueText(recent.map((row) => row.email.trim()).filter(Boolean));
    const stubs = recent.filter(isDirectoryStub);
    const note = stubs.find((row) => row.artDescription.trim())?.artDescription.trim() ?? "";
    clients.push({
      key,
      name: recent[0].customerName.trim(),
      phone: phones[0] ?? "",
      phones,
      email: emails[0] ?? "",
      emails,
      note,
      orders: recent.filter((row) => !isDirectoryStub(row)).map(toOrder),
    });
  }
  clients.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return clients;
}

export function clientMatches(client: ClientEntry, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  if (client.name.toLowerCase().includes(text)) return true;
  const key = normalizeCustomerName(text);
  if (key && client.key.includes(key)) return true;
  const digits = text.replace(/\D/g, "");
  if (digits.length >= 3) {
    return client.phones.some((phone) => phone.replace(/\D/g, "").includes(digits));
  }
  return false;
}
