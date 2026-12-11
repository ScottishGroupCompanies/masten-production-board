export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** No trailing slash. Null when objects are not publicly addressed. */
  publicUrl: string | null;
};

const REQUIRED = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"] as const;

function readPublicUrl(): string | null {
  const raw = process.env.R2_PUBLIC_URL?.trim() ?? "";
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("R2_PUBLIC_URL must be an http or https URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("R2_PUBLIC_URL must be an http or https URL.");
  }
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

/**
 * All four R2 variables together select the R2 driver.
 * A partial set is a configuration error. None set means R2 is off.
 */
export function r2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  const bucket = process.env.R2_BUCKET_NAME?.trim() ?? "";
  const values = [accountId, accessKeyId, secretAccessKey, bucket];
  const set = values.filter(Boolean).length;
  if (set === 0) return null;
  if (set < REQUIRED.length) {
    throw new Error(
      "R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME must all be set to use Cloudflare R2.",
    );
  }
  if (!/^[A-Za-z0-9]{1,64}$/.test(accountId)) throw new Error("R2_ACCOUNT_ID is invalid.");
  if (/\s/.test(accessKeyId)) throw new Error("R2_ACCESS_KEY_ID is invalid.");
  if (/\s/.test(secretAccessKey)) throw new Error("R2_SECRET_ACCESS_KEY is invalid.");
  if (!/^[a-z0-9](?:[a-z0-9.-]{1,61})[a-z0-9]$/.test(bucket) || bucket.includes("..")) {
    throw new Error("R2_BUCKET_NAME is invalid.");
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl: readPublicUrl() };
}

export function r2Configured(): boolean {
  return r2Config() !== null;
}

export function r2Endpoint(accountId: string): string {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

export function r2PublicObjectUrl(publicBase: string, storageKey: string): string {
  const encoded = storageKey.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `${publicBase.replace(/\/+$/, "")}/${encoded}`;
}

/** True when new uploads have a remote store: R2, or Vercel Blob if R2 is unset. */
export function remoteStorageConfigured(): boolean {
  if (r2Config()) return true;
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}
