export function blobToken(): string {
  return process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
}

export function blobConfigured(): boolean {
  return blobToken().length > 0;
}

export function requireBlobInProduction(): void {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    !blobToken()
  ) {
    throw new Error("BLOB_READ_WRITE_TOKEN is required in production so attachments are stored in Vercel Blob.");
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
