import { randomUUID } from "crypto";
import type { DirectUploadRequest, DirectUploadTarget, ObjectStat } from "./types";
import { assertStorageKey } from "./keys";
import { blobToken } from "./token";

/** Matches @vercel/blob BLOB_API_VERSION. Override with VERCEL_BLOB_API_VERSION_OVERRIDE. */
const BLOB_API_VERSION = "13";

export function blobUploadHeaders(input: {
  storeId: string;
  mimeType: string;
  overwrite: boolean;
  requestId: string;
}): Record<string, string> {
  const version = process.env.VERCEL_BLOB_API_VERSION_OVERRIDE?.trim() || BLOB_API_VERSION;
  return {
    "x-api-version": version,
    "x-vercel-blob-store-id": input.storeId,
    "x-vercel-blob-access": "public",
    "x-content-type": input.mimeType,
    "x-add-random-suffix": "0",
    "x-allow-overwrite": input.overwrite ? "1" : "0",
    "x-api-blob-request-id": input.requestId,
    "x-api-blob-request-attempt": "0",
  };
}

function publicBlobUrl(storeId: string, storageKey: string): string {
  const encoded = storageKey.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `https://${storeId}.public.blob.vercel-storage.com/${encoded}`;
}

export async function vercelWrite(storageKey: string, data: Buffer): Promise<void> {
  const { put } = await import("@vercel/blob");
  await put(storageKey, data, {
    access: "public",
    token: blobToken(),
    allowOverwrite: true,
  });
}

export async function vercelRead(storageKey: string): Promise<{ bytes: Buffer } | null> {
  const { list } = await import("@vercel/blob");
  const found = await list({ prefix: storageKey, token: blobToken() });
  const url = found.blobs.find((blob) => blob.pathname === storageKey)?.url;
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) return null;
  return { bytes: Buffer.from(await response.arrayBuffer()) };
}

export async function vercelRemove(storageKey: string): Promise<void> {
  const { del, list } = await import("@vercel/blob");
  const found = await list({ prefix: storageKey, token: blobToken() });
  const url = found.blobs.find((blob) => blob.pathname === storageKey)?.url;
  if (url) await del(url, { token: blobToken() });
}

export async function vercelStat(storageKey: string): Promise<ObjectStat | null> {
  const { head, BlobNotFoundError } = await import("@vercel/blob");
  try {
    const meta = await head(storageKey, { token: blobToken() });
    return {
      storageKey: meta.pathname || storageKey,
      byteSize: meta.size,
      mimeType: meta.contentType?.split(";")[0]?.trim() || "",
      url: meta.url,
    };
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    if (error instanceof Error && /does not exist/i.test(error.message)) return null;
    throw error;
  }
}

/**
 * Presigned client PUT. The bytes go to Vercel Blob, not through this server.
 * `authorization` is the app's upload grant and is intentionally omitted from the headers.
 */
export async function vercelDirectTarget(input: DirectUploadRequest): Promise<DirectUploadTarget> {
  const storageKey = assertStorageKey(input.storageKey);
  const { issueSignedToken, presignUrl, parseStoreIdFromDelegationToken } = await import("@vercel/blob");
  const validUntil = Date.now() + 60 * 60 * 1000;
  const signed = await issueSignedToken({
    token: blobToken(),
    pathname: storageKey,
    operations: ["put"],
    allowedContentTypes: [input.mimeType],
    maximumSizeInBytes: input.size,
    validUntil,
  });
  const { presignedUrl } = await presignUrl(signed, {
    access: "public",
    operation: "put",
    pathname: storageKey,
    allowedContentTypes: [input.mimeType],
    maximumSizeInBytes: input.size,
    allowOverwrite: input.overwrite,
    addRandomSuffix: false,
    validUntil,
  });
  const storeId = parseStoreIdFromDelegationToken(signed.delegationToken);
  return {
    method: "PUT",
    url: presignedUrl,
    headers: blobUploadHeaders({
      storeId,
      mimeType: input.mimeType,
      overwrite: input.overwrite,
      requestId: `${storeId}:${Date.now()}:${randomUUID()}`,
    }),
    publicUrl: publicBlobUrl(storeId, storageKey),
  };
}
