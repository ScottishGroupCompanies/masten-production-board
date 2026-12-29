import { randomUUID } from "crypto";
import { z } from "zod";
import { slugId } from "@/data/board-schema";
import { acceptedStoredMime, describeAttachment, DIRECT_UPLOAD_MAX_BYTES, IMAGE_MIME, INLINE_UPLOAD_MAX_BYTES } from "./attachment-policy";
import { CardError, TRELLO_ORIGIN } from "./board-types";
import { tidyContact } from "./contact";
import { all, get, run, transaction, type Tx } from "./db";
import { cardTitle } from "./format";
import { isOrderPdf, pdfFilename } from "./pdf";
import { resolveDimensions } from "./stock";
import { assertStorageKey, removeUpload, safeFilename, saveUpload, statUpload, storageKeyFromUrl } from "./storage";
import { parseTrelloTitle } from "./trello-title";
import { mapImportedList } from "./trello-lists";
import { isRedoListName } from "./completed-counter-model";

const ACTOR = "Trello history";
const MAX_CARDS = 100;
const MAX_BYTES = INLINE_UPLOAD_MAX_BYTES;
const MAX_TEXT = 50_000;
const LABEL_COLOR = "#97a0af";

const envelopeSchema = z.object({
  dryRun: z.boolean().optional(),
  cards: z.array(z.unknown()).min(1).max(MAX_CARDS),
});

export type ImportAttachment = {
  filename?: string;
  url?: string;
  contentBase64?: string;
  mimeType?: string;
  fileField?: string;
  /** Object already stored by POST /api/intake/uploads. Not downloaded. */
  storageKey?: string;
};

export type ImportChecklist = {
  title: string;
  items: { text: string; checked: boolean }[];
};

export type ImportComment = {
  id?: string;
  author: string;
  body: string;
  createdAt: string | null;
};

export type ImportCard = {
  trelloId: string;
  title: string;
  customerName: string;
  phone: string;
  email: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  list?: string;
  archived: boolean;
  createdAt: string | null;
  lastActivityAt: string | null;
  dueDate: string | null;
  description?: string;
  labels?: string[];
  checklists?: ImportChecklist[];
  comments?: ImportComment[];
  attachments?: ImportAttachment[];
};

export type AttachmentPlan = {
  filename: string;
  source: "url" | "upload";
  action: "store" | "replace" | "skip" | "error";
  error?: string;
};

export type HistoryCardResult = {
  trelloId: string | null;
  action: "create" | "update" | "merge" | "skip" | "error";
  reason?: string;
  cardId: string | null;
  list?: string;
  archived?: boolean;
  customerName?: string;
  workOrderNumber: string | null;
  pieceIndex: number | null;
  title?: string;
  unmatchedList?: boolean;
  attachments?: AttachmentPlan[];
};

export type HistoryImportResult = {
  dryRun: boolean;
  created: number;
  updated: number;
  merged: number;
  skipped: number;
  errors: number;
  results: HistoryCardResult[];
};

export type ImportFile = { filename: string; mimeType: string; bytes: Buffer };

export type ImportOptions = {
  files?: Map<string, ImportFile>;
  fetch?: typeof fetch;
};

type ExistingCard = {
  id: string;
  origin: string | null;
  trello_id: string | null;
  list_id: string;
  list_name: string;
  archived: number;
  customer_name: string;
  phone: string;
  email: string;
  work_order_number: string | null;
  invoice_number: string | null;
  piece_index: number | null;
  piece_count: number | null;
  size: string;
  due_date: string | null;
  art_description: string;
  created_at: string;
  updated_at: string;
};

type Decision =
  | { mode: "create" }
  | { mode: "update" | "merge"; card: ExistingCard }
  | { mode: "skip"; reason: string; card: ExistingCard | null };

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new CardError("Each card must be an object.");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== "string") throw new CardError(`${label} must be a string.`);
  return value.trim();
}

function firstText(record: Record<string, unknown>, keys: string[], label: string): string | undefined {
  for (const key of keys) {
    if (!(key in record)) continue;
    const value = text(record[key], label);
    if (value) return value;
  }
  return undefined;
}

function presentText(record: Record<string, unknown>, keys: string[], label: string): string | undefined {
  for (const key of keys) {
    if (!(key in record)) continue;
    const value = text(record[key], label);
    return value ?? "";
  }
  return undefined;
}

function flag(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return undefined;
}

function positive(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const number = Number(value.trim());
    if (number > 0) return number;
  }
  return null;
}

function timestamp(value: unknown, label: string): string | null {
  const raw = text(value, label);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new CardError(`Invalid ${label}.`);
  return date.toISOString();
}

function firstTimestamp(record: Record<string, unknown>, keys: string[], label: string): string | null {
  for (const key of keys) {
    if (!(key in record) || record[key] == null || record[key] === "") continue;
    return timestamp(record[key], label);
  }
  return null;
}

function dueDateOf(value: unknown): string | null {
  const raw = text(value, "dueDate");
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new CardError("Invalid dueDate.");
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(date);
}

function bounded(value: string | undefined, label: string): string | undefined {
  if (value == null) return undefined;
  if (value.length > MAX_TEXT) throw new CardError(`${label} is too long.`);
  return value;
}

function labelsOf(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new CardError("labels must be an array of names.");
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      if (item.trim()) names.push(item.trim().slice(0, 80));
      continue;
    }
    if (item && typeof item === "object" && "name" in item && typeof item.name === "string" && item.name.trim()) {
      names.push(item.name.trim().slice(0, 80));
      continue;
    }
    throw new CardError("Each label must be a name.");
  }
  return names;
}

function checklistsOf(value: unknown): ImportChecklist[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new CardError("checklists must be an array.");
  return value.map((entry) => {
    const record = asRecord(entry);
    const title = firstText(record, ["title", "name"], "checklist title") || "Checklist";
    const itemsRaw = record.items ?? record.checkItems;
    if (itemsRaw !== undefined && !Array.isArray(itemsRaw)) throw new CardError("Checklist items must be an array.");
    const items = (Array.isArray(itemsRaw) ? itemsRaw : []).flatMap((item) => {
      const row = asRecord(item);
      const itemText = firstText(row, ["text", "name"], "checklist item") ?? "";
      if (!itemText) return [];
      const checked = flag(row.checked) === true || row.state === "complete" || row.complete === true;
      return [{ text: itemText.slice(0, 500), checked }];
    });
    return { title: title.slice(0, 120), items };
  });
}

function commentsOf(value: unknown): ImportComment[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new CardError("comments must be an array.");
  return value.flatMap((entry) => {
    const record = asRecord(entry);
    const body = bounded(firstText(record, ["body", "text"], "comment"), "comment") ?? "";
    if (!body) return [];
    let author = firstText(record, ["author", "authorName"], "comment author") ?? "";
    if (!author && record.memberCreator && typeof record.memberCreator === "object") {
      const member = record.memberCreator as { fullName?: unknown };
      author = typeof member.fullName === "string" ? member.fullName.trim() : "";
    }
    return [{
      id: firstText(record, ["id"], "comment id"),
      author: author || "Trello",
      body,
      createdAt: firstTimestamp(record, ["createdAt", "date", "dateCreated"], "comment date"),
    }];
  });
}

function attachmentsOf(value: unknown): ImportAttachment[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new CardError("attachments must be an array.");
  return value.map((entry) => {
    const record = asRecord(entry);
    return {
      filename: firstText(record, ["filename", "name"], "attachment filename"),
      url: firstText(record, ["url"], "attachment url"),
      contentBase64: firstText(record, ["contentBase64", "data"], "attachment data"),
      mimeType: firstText(record, ["mimeType", "mime"], "attachment mime type"),
      fileField: firstText(record, ["fileField", "field"], "attachment file field"),
      storageKey: firstText(record, ["storageKey", "key"], "attachment storage key"),
    };
  });
}

export function normalizeImportCard(raw: unknown): ImportCard {
  const record = asRecord(raw);
  const trelloId = firstText(record, ["trelloId", "trelloCardId", "id"], "trello id");
  if (!trelloId) throw new CardError("Each card needs a Trello card id.");
  if (trelloId.length > 200) throw new CardError("Trello card id is too long.");
  const title = firstText(record, ["title", "name"], "title") ?? "";
  const parsed = parseTrelloTitle(title);
  const customerName = firstText(record, ["customerName", "customer"], "customer name") || parsed?.customerName || title;
  if (!customerName) throw new CardError("A card needs a customer name or a Trello title.");
  const description = bounded(presentText(record, ["description", "desc"], "description"), "description");
  const phone = firstText(record, ["phone"], "phone") || parsed?.phone || "";
  const email = firstText(record, ["email"], "email") || tidyContact(description ?? "", phone, "").email;
  const workOrderNumber = firstText(record, ["workOrderNumber", "workOrder"], "work order") || parsed?.workOrderNumber || null;
  const invoiceNumber = firstText(record, ["invoiceNumber", "invoice"], "invoice") || parsed?.invoiceNumber || null;
  const pieceIndex = positive(record.pieceIndex) ?? parsed?.pieceIndex ?? (workOrderNumber ? 1 : null);
  const pieceCount = positive(record.pieceCount) ?? parsed?.pieceCount ?? (workOrderNumber ? 1 : null);
  const size = resolveDimensions({
    size: firstText(record, ["size"], "size") || parsed?.size,
    dimensions: firstText(record, ["dimensions"], "dimensions"),
    artDescription: firstText(record, ["size", "dimensions"], "size") || parsed?.size ? undefined : description,
  });
  const archived = flag(record.archived) === true || flag(record.closed) === true;
  const due = "dueDate" in record || "due" in record ? dueDateOf(record.dueDate ?? record.due) : null;
  return {
    trelloId,
    title,
    customerName,
    phone,
    email,
    workOrderNumber,
    invoiceNumber,
    pieceIndex,
    pieceCount,
    size,
    list: firstText(record, ["list", "listName"], "list"),
    archived,
    createdAt: firstTimestamp(record, ["createdAt", "dateCreated", "created"], "createdAt"),
    lastActivityAt: firstTimestamp(record, ["lastActivityAt", "dateLastActivity", "lastActivity"], "lastActivityAt"),
    dueDate: due,
    description,
    labels: labelsOf(record.labels),
    checklists: checklistsOf(record.checklists),
    comments: commentsOf(record.comments),
    attachments: attachmentsOf(record.attachments),
  };
}

function looseId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = record.trelloId ?? record.trelloCardId ?? record.id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

function attachmentSource(item: ImportAttachment): "url" | "upload" {
  return item.url ? "url" : "upload";
}

function isUnique(error: unknown) {
  return String(error).toLowerCase().includes("unique");
}

function publicHttpUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CardError("Attachment URL must be an http(s) address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new CardError("Attachment URL must be an http(s) address.");
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]"
  ) {
    throw new CardError("Attachment URL must be a public address.");
  }
  const parts = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (parts) {
    const a = Number(parts[1]);
    const b = Number(parts[2]);
    const blocked =
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168);
    if (blocked) throw new CardError("Attachment URL must be a public address.");
  }
  return url;
}

async function readRemote(url: string, fetchImpl: typeof fetch): Promise<{ bytes: Buffer; mimeType: string }> {
  let current = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const parsed = publicHttpUrl(current);
    const response = await fetchImpl(parsed, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new CardError("Attachment URL redirected without a location.");
      current = new URL(location, parsed).toString();
      continue;
    }
    if (!response.ok) throw new CardError(`Attachment URL returned ${response.status}.`);
    const advertised = Number(response.headers.get("content-length") ?? "0");
    if (advertised > MAX_BYTES) throw new CardError("Files must be 20 MB or smaller.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new CardError("Files must be 20 MB or smaller.");
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
    return { bytes, mimeType: mime };
  }
  throw new CardError("Attachment URL redirected too many times.");
}

function filenameFromUrl(url: string): string {
  try {
    const name = new URL(url).pathname.split("/").pop() ?? "";
    return safeFilename(decodeURIComponent(name));
  } catch {
    return "attachment";
  }
}

type ReadyFile = {
  filename: string;
  mimeType: string;
  byteSize: number;
  bytes?: Buffer;
  storageKey?: string;
};

function classifyFile(file: { filename: string; mimeType: string; bytes: Buffer }): ReadyFile {
  if (file.bytes.length > MAX_BYTES) throw new CardError("Files must be 20 MB or smaller.");
  if (!file.bytes.length) throw new CardError("Attachment is empty.");
  const filename = safeFilename(file.filename || "attachment");
  if (isOrderPdf(filename, file.mimeType, file.bytes)) {
    return { filename: pdfFilename(filename), mimeType: "application/pdf", byteSize: file.bytes.length, bytes: file.bytes };
  }
  const mime = (file.mimeType || "").toLowerCase();
  if (IMAGE_MIME.has(mime)) return { filename, mimeType: mime, byteSize: file.bytes.length, bytes: file.bytes };
  throw new CardError("Attach a PDF or an image. PDFs are stored the same way as order PDFs.");
}

function ownedStorageKey(item: ImportAttachment): string | null {
  if (item.storageKey) return item.storageKey;
  if (item.url && !item.contentBase64 && !item.fileField) return storageKeyFromUrl(item.url);
  return null;
}

async function loadStored(item: ImportAttachment): Promise<ReadyFile> {
  const key = item.storageKey ? assertStorageKey(item.storageKey) : storageKeyFromUrl(item.url ?? "");
  if (!key) throw new CardError("Uploaded file was not found. Upload the file, then register it.");
  if (item.storageKey && item.url) {
    const fromUrl = storageKeyFromUrl(item.url);
    if (fromUrl && fromUrl !== key) throw new CardError("Attachment storage key does not match the url.");
  }
  const stat = await statUpload(key);
  if (!stat) throw new CardError("Uploaded file was not found. Upload the file, then register it.");
  if (stat.byteSize <= 0) throw new CardError("Attachment is empty.");
  if (stat.byteSize > DIRECT_UPLOAD_MAX_BYTES) throw new CardError("Files must be 500 MB or smaller.");
  const described = acceptedStoredMime(item.filename || key.split("/").pop() || "attachment", item.mimeType || "", stat.mimeType);
  return { filename: described.filename, mimeType: described.mimeType, byteSize: stat.byteSize, storageKey: key };
}

async function loadAttachment(item: ImportAttachment, options: ImportOptions): Promise<ReadyFile> {
  if (item.fileField) {
    const file = options.files?.get(item.fileField);
    if (!file) throw new CardError(`Missing uploaded file "${item.fileField}".`);
    return classifyFile({
      filename: item.filename || file.filename,
      mimeType: item.mimeType || file.mimeType,
      bytes: file.bytes,
    });
  }
  if (item.contentBase64) {
    const cleaned = item.contentBase64.replace(/^data:[^,]*,/, "").trim();
    return classifyFile({
      filename: item.filename || "attachment",
      mimeType: item.mimeType || "application/octet-stream",
      bytes: Buffer.from(cleaned, "base64"),
    });
  }
  if (item.storageKey || ownedStorageKey(item)) return loadStored(item);
  if (item.url) {
    const remote = await readRemote(item.url, options.fetch ?? fetch);
    return classifyFile({
      filename: item.filename || filenameFromUrl(item.url),
      mimeType: item.mimeType || remote.mimeType,
      bytes: remote.bytes,
    });
  }
  throw new CardError("Each attachment needs a url, contentBase64, storageKey, or an uploaded file.");
}

function previewFilename(item: ImportAttachment): string {
  return safeFilename(
    item.filename ||
      (item.url ? filenameFromUrl(item.url) : "") ||
      (item.storageKey ? item.storageKey.split("/").pop() || "" : "") ||
      item.fileField ||
      "attachment",
  );
}

function previewAttachment(item: ImportAttachment, options: ImportOptions, names: Set<string>, mode: Decision["mode"]): AttachmentPlan {
  const source = attachmentSource(item);
  const filename = previewFilename(item);
  try {
    if (item.fileField) {
      if (!options.files?.has(item.fileField)) throw new CardError(`Missing uploaded file "${item.fileField}".`);
    } else if (item.contentBase64) {
      // Small files still travel in the JSON body.
    } else if (item.storageKey) {
      assertStorageKey(item.storageKey);
    } else if (item.url) {
      if (!storageKeyFromUrl(item.url)) publicHttpUrl(item.url);
    } else {
      throw new CardError("Each attachment needs a url, contentBase64, storageKey, or an uploaded file.");
    }
  } catch (error) {
    return { filename, source, action: "error", error: error instanceof CardError ? error.message : "Attachment could not be read." };
  }
  if (names.has(filename.toLowerCase()) && mode === "merge") return { filename, source, action: "skip" };
  if (names.has(filename.toLowerCase()) && mode === "update") return { filename, source, action: "replace" };
  return { filename, source, action: "store" };
}

const CARD_SQL = `select cards.id, cards.origin, cards.trello_id, cards.list_id, lists.name as list_name,
  cards.archived, cards.customer_name, cards.phone, cards.email, cards.work_order_number, cards.invoice_number,
  cards.piece_index, cards.piece_count, cards.size, cards.due_date, cards.art_description, cards.created_at, cards.updated_at
  from cards join lists on lists.id = cards.list_id`;

async function findByTrello(tx: Tx, trelloId: string): Promise<ExistingCard | undefined> {
  const rows = await tx.all<ExistingCard>(`${CARD_SQL} where cards.trello_id = ?`, [trelloId]);
  return rows[0];
}

async function findByWorkOrder(tx: Tx, workOrder: string): Promise<ExistingCard[]> {
  return tx.all<ExistingCard>(`${CARD_SQL} where cards.work_order_number = ? order by cards.piece_index`, [workOrder]);
}

function samePiece(card: ExistingCard, pieceIndex: number | null): boolean {
  return Number(card.piece_index) === Number(pieceIndex ?? 1);
}

function decide(card: ImportCard, byTrello: ExistingCard | undefined, family: ExistingCard[]): Decision {
  if (byTrello) {
    return { mode: byTrello.origin === TRELLO_ORIGIN ? "update" : "merge", card: byTrello };
  }
  if (!card.workOrderNumber) return { mode: "create" };
  const live = family.filter((row) => row.origin !== TRELLO_ORIGIN);
  const historical = family.filter((row) => row.origin === TRELLO_ORIGIN);
  if (live.length === 1) return { mode: "merge", card: live[0] };
  if (live.length > 1) {
    const match = live.find((row) => samePiece(row, card.pieceIndex));
    if (!match) {
      return {
        mode: "skip",
        card: null,
        reason: `Work order ${card.workOrderNumber} already has live cards. Piece ${card.pieceIndex ?? 1} was not matched, so nothing was created.`,
      };
    }
    return { mode: "merge", card: match };
  }
  const exact = historical.find((row) => samePiece(row, card.pieceIndex));
  if (!exact) return { mode: "create" };
  if (exact.trello_id && exact.trello_id !== card.trelloId) {
    return {
      mode: "skip",
      card: exact,
      reason: `Work order ${card.workOrderNumber} piece ${card.pieceIndex ?? 1} was already imported from Trello card ${exact.trello_id}.`,
    };
  }
  return { mode: "update", card: exact };
}

async function ensureLabel(tx: Tx, name: string): Promise<string> {
  const found = await tx.all<{ id: string }>("select id from labels where lower(name) = lower(?)", [name]);
  if (found[0]) return found[0].id;
  const base = slugId("label", name);
  const taken = await tx.all<{ id: string }>("select id from labels where id = ?", [base]);
  const id = taken[0] ? `${base}-${randomUUID().slice(0, 8)}` : base;
  const position = await tx.all<{ position: number }>("select coalesce(max(position), -1) as position from labels");
  await tx.run("insert into labels (id, name, color, position) values (?, ?, ?, ?)", [
    id,
    name,
    LABEL_COLOR,
    Number(position[0]?.position ?? -1) + 1,
  ]);
  return id;
}

async function applyLabels(tx: Tx, cardId: string, names: string[] | undefined, replace: boolean) {
  if (!names) return;
  if (replace) await tx.run("delete from card_labels where card_id = ?", [cardId]);
  for (const name of names) {
    const id = await ensureLabel(tx, name);
    await tx.run("insert into card_labels (card_id, label_id) values (?, ?) on conflict (card_id, label_id) do nothing", [cardId, id]);
  }
}

async function insertChecklists(tx: Tx, cardId: string, lists: ImportChecklist[], start: number) {
  for (const [index, list] of lists.entries()) {
    const checklistId = randomUUID();
    await tx.run("insert into checklists (id, card_id, title, position) values (?, ?, ?, ?)", [
      checklistId,
      cardId,
      list.title,
      start + index,
    ]);
    for (const [itemIndex, item] of list.items.entries()) {
      await tx.run(
        "insert into checklist_items (id, checklist_id, text, checked, position) values (?, ?, ?, ?, ?)",
        [randomUUID(), checklistId, item.text, item.checked ? 1 : 0, itemIndex],
      );
    }
  }
}

async function applyChecklists(tx: Tx, cardId: string, lists: ImportChecklist[] | undefined, replace: boolean) {
  if (!lists) return;
  if (replace) {
    await tx.run("delete from checklist_items where checklist_id in (select id from checklists where card_id = ?)", [cardId]);
    await tx.run("delete from checklists where card_id = ?", [cardId]);
    await insertChecklists(tx, cardId, lists, 0);
    return;
  }
  const existing = await tx.all<{ title: string }>("select title from checklists where card_id = ?", [cardId]);
  const have = new Set(existing.map((row) => row.title.toLowerCase()));
  await insertChecklists(
    tx,
    cardId,
    lists.filter((list) => !have.has(list.title.toLowerCase())),
    existing.length,
  );
}

function commentKey(trelloId: string, comment: ImportComment): string {
  if (comment.id) return `trello:${comment.id}`;
  return `trello:${trelloId}:${comment.createdAt ?? ""}:${comment.author}:${comment.body}`;
}

async function noteOnce(tx: Tx, cardId: string, summary: string) {
  const prior = await tx.all<{ id: string }>("select id from activity where card_id = ? and summary = ?", [cardId, summary]);
  if (prior[0]) return;
  await tx.run(
    "insert into activity (id, card_id, actor_name, actor_user_id, kind, summary, created_at) values (?, ?, ?, null, 'import', ?, ?)",
    [randomUUID(), cardId, ACTOR, summary, new Date().toISOString()],
  );
}

async function applyComments(tx: Tx, cardId: string, trelloId: string, comments: ImportComment[] | undefined, when: string) {
  if (!comments) return;
  const seen = new Set<string>();
  for (const comment of comments) {
    const externalId = commentKey(trelloId, comment);
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const found = await tx.all<{ id: string }>("select id from notes where card_id = ? and external_id = ?", [cardId, externalId]);
    if (found[0]) continue;
    await tx.run(
      "insert into notes (id, card_id, author_name, author_user_id, body, created_at, external_id) values (?, ?, ?, null, ?, ?, ?)",
      [randomUUID(), cardId, comment.author, comment.body, comment.createdAt ?? when, externalId],
    );
  }
}

async function nextPosition(tx: Tx, listId: string): Promise<number> {
  const row = await tx.all<{ position: number }>("select coalesce(max(position), -1000) as position from cards where list_id = ?", [listId]);
  return Number(row[0]?.position ?? 0) + 1000;
}

function displayTitle(card: {
  customerName: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  phone: string;
}): string {
  return cardTitle(card);
}

function storedName(item: ImportAttachment): string {
  const raw = item.filename || item.storageKey?.split("/").pop() || (item.url ? filenameFromUrl(item.url) : "") || "attachment";
  try {
    return describeAttachment({ filename: raw, mimeType: item.mimeType || "" }).filename;
  } catch {
    return safeFilename(raw);
  }
}

function isStoredAttachment(item: ImportAttachment): boolean {
  return !item.fileField && !item.contentBase64 && Boolean(item.storageKey || (item.url && storageKeyFromUrl(item.url)));
}

async function persistAttachment(
  cardId: string,
  file: ReadyFile,
  existing: { id: string; storage_key: string } | undefined,
  when: string,
): Promise<void> {
  const storageKey = file.storageKey ?? existing?.storage_key ?? `${cardId}/${randomUUID()}-${file.filename}`;
  if (!file.storageKey) {
    if (!file.bytes) throw new CardError("Attachment is empty.");
    await saveUpload(storageKey, file.bytes, file.mimeType);
  }
  const previousKey = existing?.storage_key;
  await transaction(async (tx) => {
    if (existing) {
      await tx.run("update attachments set mime_type = ?, byte_size = ?, storage_key = ? where id = ?", [
        file.mimeType,
        file.byteSize,
        storageKey,
        existing.id,
      ]);
      return;
    }
    const covers = await tx.all<{ id: string }>("select id from attachments where card_id = ? and is_cover = 1", [cardId]);
    const isCover = file.mimeType.startsWith("image/") && covers.length === 0 ? 1 : 0;
    await tx.run(
      "insert into attachments (id, card_id, filename, mime_type, byte_size, storage_key, is_cover, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
      [randomUUID(), cardId, file.filename, file.mimeType, file.byteSize, storageKey, isCover, when],
    );
  });
  if (previousKey && previousKey !== storageKey) {
    await removeUpload(previousKey).catch((error) => {
      console.error(`Could not delete attachment ${previousKey}`, error);
    });
  }
}

async function storeAttachments(
  cardId: string,
  card: { attachments?: ImportAttachment[] },
  mode: "update" | "merge" | "create",
  when: string,
  options: ImportOptions,
): Promise<AttachmentPlan[]> {
  if (!card.attachments?.length) return [];
  const plans: AttachmentPlan[] = [];
  for (const item of card.attachments) {
    const source = attachmentSource(item);
    try {
      if (isStoredAttachment(item)) {
        const guessed = storedName(item);
        const existing = await all<{ id: string; storage_key: string }>(
          "select id, storage_key from attachments where card_id = ? and lower(filename) = lower(?)",
          [cardId, guessed],
        );
        if (existing[0] && mode === "merge") {
          plans.push({ filename: guessed, source, action: "skip" });
          continue;
        }
        const file = await loadStored(item);
        const matched =
          existing[0] ??
          (
            await all<{ id: string; storage_key: string }>(
              "select id, storage_key from attachments where card_id = ? and lower(filename) = lower(?)",
              [cardId, file.filename],
            )
          )[0];
        if (matched && mode === "merge") {
          plans.push({ filename: file.filename, source, action: "skip" });
          continue;
        }
        await persistAttachment(cardId, file, matched, when);
        plans.push({ filename: file.filename, source, action: matched ? "replace" : "store" });
        continue;
      }
      const file = await loadAttachment(item, options);
      const existing = await all<{ id: string; storage_key: string }>(
        "select id, storage_key from attachments where card_id = ? and lower(filename) = lower(?)",
        [cardId, file.filename],
      );
      if (existing[0] && mode === "merge") {
        plans.push({ filename: file.filename, source, action: "skip" });
        continue;
      }
      await persistAttachment(cardId, file, existing[0], when);
      plans.push({ filename: file.filename, source, action: existing[0] ? "replace" : "store" });
    } catch (error) {
      const filename = safeFilename(item.filename || item.storageKey?.split("/").pop() || item.fileField || "attachment");
      plans.push({
        filename,
        source,
        action: "error",
        error: error instanceof CardError ? error.message : "Attachment could not be stored.",
      });
    }
  }
  return plans;
}

function resultOf(
  card: ImportCard,
  action: HistoryCardResult["action"],
  extra: Partial<HistoryCardResult>,
): HistoryCardResult {
  return {
    trelloId: card.trelloId,
    action,
    cardId: extra.cardId ?? null,
    workOrderNumber: card.workOrderNumber,
    pieceIndex: card.pieceIndex,
    customerName: extra.customerName ?? card.customerName,
    title: extra.title,
    list: extra.list,
    archived: extra.archived,
    reason: extra.reason,
    unmatchedList: extra.unmatchedList,
    attachments: extra.attachments,
  };
}

async function importOne(card: ImportCard, dryRun: boolean, options: ImportOptions): Promise<HistoryCardResult> {
  const planned = await transaction(async (tx) => {
    const lists = await tx.all<{ id: string; name: string }>("select id, name from lists order by position");
    const mapped = mapImportedList(card.list, lists, card.archived);
    const byTrello = await findByTrello(tx, card.trelloId);
    const family = card.workOrderNumber ? await findByWorkOrder(tx, card.workOrderNumber) : [];
    const decision = decide(card, byTrello, family);
    const createdAt = card.createdAt ?? new Date().toISOString();
    const updatedAt = card.lastActivityAt ?? card.createdAt ?? createdAt;
    const names = new Set<string>();
    if (decision.mode === "update" || decision.mode === "merge") {
      const files = await tx.all<{ filename: string }>("select filename from attachments where card_id = ?", [decision.card.id]);
      for (const file of files) names.add(file.filename.toLowerCase());
    }
    const attachments = card.attachments?.map((item) => previewAttachment(item, options, names, decision.mode));
    if (decision.mode === "skip") {
      return resultOf(card, "skip", {
        cardId: decision.card?.id ?? null,
        reason: decision.reason,
        list: decision.card?.list_name,
        archived: decision.card ? Number(decision.card.archived) === 1 : undefined,
        customerName: decision.card?.customer_name,
        attachments,
      });
    }
    if (dryRun) {
      const title = displayTitle({
        customerName: decision.mode === "merge" ? decision.card.customer_name : card.customerName,
        workOrderNumber: decision.mode === "merge" ? decision.card.work_order_number : card.workOrderNumber,
        invoiceNumber: decision.mode === "merge" ? (decision.card.invoice_number || card.invoiceNumber) : card.invoiceNumber,
        pieceIndex: decision.mode === "merge" ? decision.card.piece_index : card.pieceIndex,
        pieceCount: decision.mode === "merge" ? decision.card.piece_count : card.pieceCount,
        size: decision.mode === "merge" ? (decision.card.size || card.size) : card.size,
        phone: decision.mode === "merge" ? (decision.card.phone || card.phone) : card.phone,
      });
      return resultOf(card, decision.mode === "create" ? "create" : decision.mode, {
        cardId: decision.mode === "create" ? null : decision.card.id,
        list: decision.mode === "merge" ? decision.card.list_name : mapped.listName,
        archived: decision.mode === "merge" ? Number(decision.card.archived) === 1 : mapped.archived,
        customerName: decision.mode === "merge" ? decision.card.customer_name : card.customerName,
        title,
        unmatchedList: decision.mode === "merge" ? false : mapped.unmatched,
        reason: decision.mode === "merge" ? "Live card kept. Only blank history fields, notes, checklists, labels, and new files would be filled in." : undefined,
        attachments,
      });
    }

    let cardId: string;
    let listName = mapped.listName;
    let archived = mapped.archived;
    let customerName = card.customerName;
    if (decision.mode === "create") {
      cardId = randomUUID();
      const position = await nextPosition(tx, mapped.listId);
      await tx.run(
        `insert into cards (
          id, list_id, position, archived, customer_name, phone, email, work_order_number, invoice_number,
          piece_index, piece_count, size, due_date, art_description, trello_id, origin, created_at, updated_at
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cardId,
          mapped.listId,
          position,
          mapped.archived ? 1 : 0,
          card.customerName,
          card.phone,
          card.email,
          card.workOrderNumber,
          card.invoiceNumber,
          card.pieceIndex,
          card.pieceCount,
          card.size,
          card.dueDate,
          card.description ?? "",
          card.trelloId,
          TRELLO_ORIGIN,
          createdAt,
          updatedAt,
        ],
      );
      await applyLabels(tx, cardId, card.labels, true);
      await applyChecklists(tx, cardId, card.checklists, true);
      await applyComments(tx, cardId, card.trelloId, card.comments, createdAt);
      await noteOnce(tx, cardId, `Imported Trello card ${card.trelloId}.`);
      if (isRedoListName(mapped.listName)) {
        await tx.run("update cards set went_through_redo = 1 where id = ?", [cardId]);
      }
    } else if (decision.mode === "update") {
      const current = decision.card;
      cardId = current.id;
      const listChanged = current.list_id !== mapped.listId;
      const position = listChanged ? await nextPosition(tx, mapped.listId) : null;
      customerName = card.customerName;
      listName = mapped.listName;
      archived = mapped.archived;
      await tx.run(
        `update cards set list_id = ?, position = coalesce(?, position), archived = ?, customer_name = ?, phone = ?, email = ?,
          work_order_number = ?, invoice_number = ?, piece_index = ?, piece_count = ?, size = ?, due_date = ?,
          art_description = ?, trello_id = ?, origin = ?, created_at = ?, updated_at = ?
         where id = ?`,
        [
          mapped.listId,
          position,
          mapped.archived ? 1 : 0,
          card.customerName,
          card.phone,
          card.email,
          card.workOrderNumber,
          card.invoiceNumber,
          card.pieceIndex,
          card.pieceCount,
          card.size,
          card.dueDate,
          card.description ?? current.art_description,
          card.trelloId,
          TRELLO_ORIGIN,
          card.createdAt ?? current.created_at,
          card.lastActivityAt ?? card.createdAt ?? current.updated_at,
          cardId,
        ],
      );
      await applyLabels(tx, cardId, card.labels, true);
      await applyChecklists(tx, cardId, card.checklists, true);
      await applyComments(tx, cardId, card.trelloId, card.comments, createdAt);
      await noteOnce(tx, cardId, `Updated historical import from Trello card ${card.trelloId}.`);
      if (isRedoListName(mapped.listName)) {
        await tx.run("update cards set went_through_redo = 1 where id = ?", [cardId]);
      }
    } else {
      const current = decision.card;
      cardId = current.id;
      customerName = current.customer_name;
      listName = current.list_name;
      archived = Number(current.archived) === 1;
      const phone = current.phone.trim() ? current.phone : card.phone;
      const email = current.email.trim() ? current.email : card.email;
      const size = current.size.trim() ? current.size : card.size;
      const invoice = current.invoice_number?.trim() ? current.invoice_number : card.invoiceNumber;
      const due = current.due_date || card.dueDate;
      const description = current.art_description.trim() ? current.art_description : (card.description ?? "");
      const trelloId = current.trello_id?.trim() ? current.trello_id : card.trelloId;
      await tx.run(
        `update cards set phone = ?, email = ?, invoice_number = ?, size = ?, due_date = ?, art_description = ?, trello_id = ?
         where id = ?`,
        [phone, email, invoice, size, due, description, trelloId, cardId],
      );
      await applyLabels(tx, cardId, card.labels, false);
      await applyChecklists(tx, cardId, card.checklists, false);
      await applyComments(tx, cardId, card.trelloId, card.comments, createdAt);
      await noteOnce(tx, cardId, `Filled missing history from Trello card ${card.trelloId} without changing the live card.`);
    }
    const storedPiece = decision.mode === "merge" ? decision.card.piece_index : card.pieceIndex;
    const storedCount = decision.mode === "merge" ? decision.card.piece_count : card.pieceCount;
    const title = displayTitle({
      customerName,
      workOrderNumber: decision.mode === "merge" ? decision.card.work_order_number : card.workOrderNumber,
      invoiceNumber: decision.mode === "merge" ? (decision.card.invoice_number || card.invoiceNumber) : card.invoiceNumber,
      pieceIndex: storedPiece,
      pieceCount: storedCount,
      size: decision.mode === "merge" ? (decision.card.size || card.size) : card.size,
      phone: decision.mode === "merge" ? (decision.card.phone || card.phone) : card.phone,
    });
    return {
      draft: resultOf(card, decision.mode, {
        cardId,
        list: listName,
        archived,
        customerName,
        title,
        unmatchedList: decision.mode === "merge" ? false : mapped.unmatched,
        reason: decision.mode === "merge" ? "Live card kept. Only blank history fields, notes, checklists, labels, and new files were filled in." : undefined,
      }),
      mode: decision.mode,
      when: createdAt,
    };
  });

  if ("draft" in planned) {
    const attachments = await storeAttachments(planned.draft.cardId ?? "", card, planned.mode, planned.when, options);
    return { ...planned.draft, attachments };
  }
  return planned;
}

/**
 * Import Trello cards without moving them, checking stock, or notifying anyone.
 * The same Trello id updates the imported card. A live intake card for that work order is not overwritten.
 */
export async function importHistory(body: unknown, options: ImportOptions = {}): Promise<HistoryImportResult> {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success) {
    const tooMany = body && typeof body === "object" && Array.isArray((body as { cards?: unknown }).cards) && (body as { cards: unknown[] }).cards.length > MAX_CARDS;
    throw new CardError(
      tooMany
        ? `Import up to ${MAX_CARDS} cards at a time. Run it again for the next batch. Cards already imported are updated, not duplicated.`
        : "Send { cards: [ ... ] }. Set dryRun to true to preview.",
    );
  }
  const dryRun = parsed.data.dryRun === true;
  const results: HistoryCardResult[] = [];
  for (const raw of parsed.data.cards) {
    try {
      results.push(await importOne(normalizeImportCard(raw), dryRun, options));
    } catch (error) {
      if (isUnique(error)) {
        results.push({
          trelloId: looseId(raw),
          action: "error",
          cardId: null,
          workOrderNumber: null,
          pieceIndex: null,
          reason: "That work order and piece already exists.",
        });
        continue;
      }
      if (!(error instanceof CardError)) console.error(error);
      results.push({
        trelloId: looseId(raw),
        action: "error",
        cardId: null,
        workOrderNumber: null,
        pieceIndex: null,
        reason: error instanceof CardError ? error.message : "Could not import this card.",
      });
    }
  }
  const count = (action: HistoryCardResult["action"]) => results.filter((item) => item.action === action).length;
  if (!dryRun && results.some((item) => item.action === "create" || item.action === "update" || item.action === "merge")) {
    await run(
      `insert into meta (key, value) values (?, ?)
       on conflict(key) do update set value = excluded.value`,
      ["board_revision", randomUUID()],
    );
  }
  return {
    dryRun,
    created: count("create"),
    updated: count("update"),
    merged: count("merge"),
    skipped: count("skip"),
    errors: count("error"),
    results,
  };
}

/**
 * Attach one file that is already in storage.
 * A Trello card replaces the same filename. A live card keeps the file it already has.
 * Either way a second row is not inserted.
 */
export async function registerImportedAttachment(input: {
  cardId?: string;
  trelloId?: string;
  attachment: ImportAttachment;
}): Promise<{ cardId: string; plan: AttachmentPlan }> {
  const cardId = input.cardId?.trim() ?? "";
  const trelloId = input.trelloId?.trim() ?? "";
  if (!cardId && !trelloId) throw new CardError("Provide a cardId or a trelloId.");
  const card = cardId
    ? await get<{ id: string; origin: string | null; trello_id: string | null }>(
        "select id, origin, trello_id from cards where id = ?",
        [cardId],
      )
    : await get<{ id: string; origin: string | null; trello_id: string | null }>(
        "select id, origin, trello_id from cards where trello_id = ?",
        [trelloId],
      );
  if (!card) {
    throw new CardError(cardId ? "Card not found." : "Import the card before registering its file.", 404);
  }
  if (trelloId && card.trello_id && card.trello_id !== trelloId) {
    throw new CardError("That card does not match the Trello id.");
  }
  const mode = card.origin === TRELLO_ORIGIN ? "update" : "merge";
  const plans = await storeAttachments(card.id, { attachments: [input.attachment] }, mode, new Date().toISOString(), {});
  const plan = plans[0] ?? {
    filename: safeFilename(input.attachment.filename || "attachment"),
    source: attachmentSource(input.attachment),
    action: "error" as const,
    error: "Attachment could not be stored.",
  };
  return { cardId: card.id, plan };
}
