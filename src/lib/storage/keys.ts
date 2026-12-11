import path from "path";
import { CardError } from "../board-types";

export function safeFilename(name: string): string {
  const base = path.basename(name).replace(/[^\w.\- ()]+/g, "_").trim();
  return base.slice(0, 120) || "file";
}

/** Path stored in the database and used as the blob pathname. Rejects traversal. */
export function assertStorageKey(storageKey: string): string {
  const key = storageKey.trim();
  if (!key || key.length > 900) throw new CardError("Invalid storage key.");
  if (key.startsWith("/") || key.includes("\\") || key.includes("..") || key.includes("//")) {
    throw new CardError("Invalid storage key.");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9/_\-. ()]*$/.test(key)) throw new CardError("Invalid storage key.");
  return key;
}

export function storageKeyFromBlobUrl(url: string, storeId: string): string | null {
  if (!storeId) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  const suffixes = [".public.blob.vercel-storage.com", ".private.blob.vercel-storage.com"];
  const suffix = suffixes.find((item) => host.endsWith(item));
  if (!suffix) return null;
  const owner = host.slice(0, -suffix.length);
  if (owner !== storeId.toLowerCase()) return null;
  let key = "";
  try {
    key = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  try {
    return assertStorageKey(key);
  } catch {
    return null;
  }
}
