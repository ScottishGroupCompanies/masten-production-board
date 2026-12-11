import { remoteStorageConfigured } from "./r2-config";

export function blobToken(): string {
  return process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
}

export function blobConfigured(): boolean {
  return blobToken().length > 0;
}

export function requireRemoteStorageInProduction(): void {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (!remoteStorageConfigured()) {
    throw new Error(
      "Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME, or BLOB_READ_WRITE_TOKEN, so attachments are stored remotely.",
    );
  }
}

/** Store id embedded in a Vercel Blob read-write token (`vercel_blob_rw_<storeId>_...`). */
export function storeIdFromReadWriteToken(token: string): string {
  const parts = token.split("_");
  if (parts[0] !== "vercel" || parts[1] !== "blob" || parts[2] !== "rw") return "";
  const storeId = parts[3] ?? "";
  if (!storeId) return "";
  return storeId.startsWith("store_") ? storeId.slice("store_".length) : storeId;
}
