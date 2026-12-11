import { randomUUID } from "crypto";
import type { DirectUploadIssue } from "./attachment-types";
import { assertDirectUpload } from "./attachment-policy";
import { CardError, TRELLO_ORIGIN } from "./board-types";
import { get } from "./db";
import { createDirectUpload } from "./storage";
import { assertStorageKey } from "./storage/keys";
import { signUploadGrant } from "./upload-grant";

type CardRow = { id: string; origin: string | null; trello_id: string | null };
type FileRow = { storage_key: string };

type PlannedUpload = {
  action: "store" | "replace" | "skip";
  storageKey: string;
  filename: string;
  mimeType: string;
  size: number;
  overwrite: boolean;
  cardId: string | null;
  trelloId: string | null;
  reason?: string;
};

function newStorageKey(prefix: string, filename: string): string {
  return assertStorageKey(`${prefix}/${randomUUID()}-${filename}`);
}

function reusableKey(storageKey: string): string | null {
  try {
    return assertStorageKey(storageKey);
  } catch {
    return null;
  }
}

function trelloPrefix(trelloId: string): string {
  const safe = trelloId.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 80);
  if (!safe) throw new CardError("Trello card id is empty.");
  return `intake/${safe}`;
}

function idsOf(input: { cardId?: string; trelloId?: string }): { cardId: string; trelloId: string } {
  const cardId = input.cardId?.trim() ?? "";
  const trelloId = input.trelloId?.trim() ?? "";
  if (!cardId && !trelloId) throw new CardError("Provide a cardId or a trelloId.");
  if (cardId.length > 80 || trelloId.length > 200) throw new CardError("Card id is too long.");
  return { cardId, trelloId };
}

async function loadCard(cardId: string, trelloId: string): Promise<CardRow | undefined> {
  if (cardId) {
    const card = await get<CardRow>("select id, origin, trello_id from cards where id = ?", [cardId]);
    if (!card) throw new CardError("Card not found.", 404);
    if (trelloId && card.trello_id && card.trello_id !== trelloId) {
      throw new CardError("That card does not match the Trello id.");
    }
    return card;
  }
  return get<CardRow>("select id, origin, trello_id from cards where trello_id = ?", [trelloId]);
}

export async function planIntakeUpload(input: {
  filename: string;
  mimeType: string;
  size: number;
  cardId?: string;
  trelloId?: string;
}): Promise<PlannedUpload> {
  const described = assertDirectUpload(input);
  const { cardId, trelloId } = idsOf(input);
  const card = await loadCard(cardId, trelloId);
  const existing = card
    ? await get<FileRow>("select storage_key from attachments where card_id = ? and lower(filename) = lower(?)", [
        card.id,
        described.filename,
      ])
    : undefined;
  if (card && existing && card.origin !== TRELLO_ORIGIN) {
    return {
      action: "skip",
      storageKey: existing.storage_key,
      filename: described.filename,
      mimeType: described.mimeType,
      size: input.size,
      overwrite: false,
      cardId: card.id,
      trelloId: trelloId || card.trello_id,
      reason: "This card already has this file.",
    };
  }
  const overwrite = Boolean(existing);
  const storageKey =
    (overwrite && existing && reusableKey(existing.storage_key)) ||
    newStorageKey(card ? card.id : trelloPrefix(trelloId), described.filename);
  return {
    action: overwrite ? "replace" : "store",
    storageKey,
    filename: described.filename,
    mimeType: described.mimeType,
    size: input.size,
    overwrite,
    cardId: card?.id ?? null,
    trelloId: trelloId || card?.trello_id || null,
  };
}

export async function planStaffUpload(input: {
  filename: string;
  mimeType: string;
  size: number;
  cardId: string;
  kind: "pdf" | "photo";
}): Promise<PlannedUpload> {
  const described = assertDirectUpload(input);
  const cardId = input.cardId.trim();
  if (!cardId) throw new CardError("Provide a cardId.");
  if (cardId.length > 80) throw new CardError("Card id is too long.");
  const card = await get<CardRow>("select id, origin, trello_id from cards where id = ?", [cardId]);
  if (!card) throw new CardError("Card not found.", 404);
  const existing = await get<FileRow>("select storage_key from attachments where card_id = ? and filename = ?", [
    card.id,
    described.filename,
  ]);
  const overwrite = Boolean(existing);
  const storageKey = (overwrite && existing && reusableKey(existing.storage_key)) || newStorageKey(card.id, described.filename);
  return {
    action: overwrite ? "replace" : "store",
    storageKey,
    filename: described.filename,
    mimeType: described.mimeType,
    size: input.size,
    overwrite,
    cardId: card.id,
    trelloId: card.trello_id,
  };
}

export async function issueUploadTarget(plan: PlannedUpload, origin: string, purpose: "intake" | "staff"): Promise<DirectUploadIssue> {
  if (plan.action === "skip") {
    return {
      action: "skip",
      storageKey: plan.storageKey,
      filename: plan.filename,
      mimeType: plan.mimeType,
      size: plan.size,
      url: null,
      reason: plan.reason,
    };
  }
  const token = signUploadGrant({
    purpose,
    storageKey: plan.storageKey,
    filename: plan.filename,
    mimeType: plan.mimeType,
    size: plan.size,
    cardId: plan.cardId,
    trelloId: plan.trelloId,
  });
  const target = await createDirectUpload({
    storageKey: plan.storageKey,
    mimeType: plan.mimeType,
    size: plan.size,
    overwrite: plan.overwrite,
    origin,
    authorization: `Bearer ${token}`,
  });
  return {
    action: plan.action,
    storageKey: plan.storageKey,
    filename: plan.filename,
    mimeType: plan.mimeType,
    size: plan.size,
    token,
    url: target.publicUrl,
    upload: { method: target.method, url: target.url, headers: target.headers },
  };
}
