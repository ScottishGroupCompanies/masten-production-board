import type { DirectUploadRequest, DirectUploadTarget, ObjectStat } from "./types";
import { assertStorageKey, safeFilename, storageKeyFromBlobUrl } from "./keys";
import { localDirectTarget, localRead, localRemove, localStat, localWrite } from "./local";
import { blobConfigured, blobToken, requireBlobInProduction, storeIdFromReadWriteToken } from "./token";
import { vercelDirectTarget, vercelRead, vercelRemove, vercelStat, vercelWrite } from "./vercel-blob";

export { safeFilename, assertStorageKey };
export type { DirectUploadRequest, DirectUploadTarget, ObjectStat };

export function storageKeyFromUrl(url: string): string | null {
  return storageKeyFromBlobUrl(url, storeIdFromReadWriteToken(blobToken()));
}

export async function saveUpload(storageKey: string, data: Buffer): Promise<void> {
  requireBlobInProduction();
  if (blobConfigured()) await vercelWrite(storageKey, data);
  try {
    await localWrite(storageKey, data);
  } catch (error) {
    if (!blobConfigured()) throw error;
  }
}

export async function readUpload(storageKey: string): Promise<Buffer> {
  requireBlobInProduction();
  try {
    return await localRead(storageKey);
  } catch (error) {
    if (!blobConfigured()) throw error;
    const remote = await vercelRead(storageKey);
    if (!remote) throw error;
    return remote.bytes;
  }
}

export async function removeUpload(storageKey: string): Promise<void> {
  try {
    await localRemove(storageKey);
  } catch {
    // A remote object may not have a local copy.
  }
  if (blobConfigured()) {
    try {
      await vercelRemove(storageKey);
    } catch {
      // Local copy is the source of truth when Blob is not configured for this key.
    }
  }
}

export async function statUpload(storageKey: string): Promise<ObjectStat | null> {
  const key = assertStorageKey(storageKey);
  if (blobConfigured()) {
    const remote = await vercelStat(key);
    if (remote) return remote;
  }
  return localStat(key);
}

/** Where the client should PUT the file bytes. Remote storage when Blob is configured, otherwise local disk. */
export async function createDirectUpload(input: DirectUploadRequest): Promise<DirectUploadTarget> {
  requireBlobInProduction();
  assertStorageKey(input.storageKey);
  if (blobConfigured()) return vercelDirectTarget(input);
  return localDirectTarget(input);
}

export function directBytesAcceptedLocally(): boolean {
  return !blobConfigured();
}
