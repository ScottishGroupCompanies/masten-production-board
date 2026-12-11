import { createHmac, timingSafeEqual } from "crypto";
import { CardError } from "./board-types";
import { intakeApiKey } from "./config";
import { assertStorageKey } from "./storage/keys";

export type UploadGrant = {
  v: 1;
  purpose: "intake" | "staff";
  storageKey: string;
  filename: string;
  mimeType: string;
  size: number;
  cardId: string | null;
  trelloId: string | null;
  exp: number;
};

const HOUR_MS = 60 * 60 * 1000;

function secret(): string {
  const key = intakeApiKey();
  if (!key) throw new CardError("INTAKE_API_KEY is not configured.", 503);
  return key;
}

export function signUploadGrant(grant: Omit<UploadGrant, "v" | "exp"> & { exp?: number }): string {
  const full: UploadGrant = {
    v: 1,
    purpose: grant.purpose,
    storageKey: assertStorageKey(grant.storageKey),
    filename: grant.filename,
    mimeType: grant.mimeType,
    size: grant.size,
    cardId: grant.cardId,
    trelloId: grant.trelloId,
    exp: grant.exp ?? Date.now() + HOUR_MS,
  };
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readUploadGrant(token: string, purpose?: UploadGrant["purpose"]): UploadGrant {
  const parts = token.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new CardError("Upload token is invalid.");
  const [body, sig] = parts;
  const expected = createHmac("sha256", secret()).update(body).digest("base64url");
  const provided = Buffer.from(sig);
  const wanted = Buffer.from(expected);
  if (provided.length !== wanted.length || !timingSafeEqual(provided, wanted)) {
    throw new CardError("Upload token is invalid.");
  }
  let parsed: UploadGrant;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as UploadGrant;
  } catch {
    throw new CardError("Upload token is invalid.");
  }
  if (parsed.v !== 1 || (parsed.purpose !== "intake" && parsed.purpose !== "staff")) {
    throw new CardError("Upload token is invalid.");
  }
  if (purpose && parsed.purpose !== purpose) throw new CardError("Upload token is invalid.");
  if (!Number.isSafeInteger(parsed.exp) || parsed.exp < Date.now()) throw new CardError("Upload token has expired.");
  if (!Number.isSafeInteger(parsed.size) || parsed.size <= 0) throw new CardError("Upload token is invalid.");
  if (typeof parsed.filename !== "string" || typeof parsed.mimeType !== "string") {
    throw new CardError("Upload token is invalid.");
  }
  assertStorageKey(parsed.storageKey);
  return parsed;
}
