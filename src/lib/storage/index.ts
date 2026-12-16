import type { DirectUploadRequest, DirectUploadTarget, ObjectStat } from "./types";
import { assertStorageKey, safeFilename, storageKeyFromBlobUrl } from "./keys";
import { localDirectTarget, localRead, localRemove, localStat, localWrite } from "./local";
import { r2Configured, r2Config, r2PublicObjectUrl } from "./r2-config";
import { r2DirectTarget, r2PresignedGet, r2Read, r2Remove, r2Stat, r2Write } from "./r2";
import { blobConfigured, blobToken, requireRemoteStorageInProduction, storeIdFromReadWriteToken } from "./token";
import { vercelDirectTarget, vercelRead, vercelRemove, vercelStat, vercelWrite } from "./vercel-blob";

export { safeFilename, assertStorageKey };
export type { DirectUploadRequest, DirectUploadTarget, ObjectStat };

type BlobReader = (storageKey: string) => Promise<{ bytes: Buffer } | null>;
type BlobStatter = (storageKey: string) => Promise<ObjectStat | null>;

let blobReaderForTests: BlobReader | null = null;
let blobStatterForTests: BlobStatter | null = null;

/** Test hook for legacy Vercel Blob reads while R2 is the active driver. */
export function setBlobReaderForTests(reader: BlobReader | null, statter?: BlobStatter | null): void {
  blobReaderForTests = reader;
  blobStatterForTests = statter ?? null;
}

export function storageKeyFromUrl(url: string): string | null {
  return storageKeyFromBlobUrl(url, storeIdFromReadWriteToken(blobToken()));
}

export type LocatedAttachment =
  | { kind: "redirect"; url: string }
  | { kind: "bytes"; bytes: Buffer }
  | { kind: "missing" };

export async function saveUpload(storageKey: string, data: Buffer, mimeType?: string): Promise<void> {
  requireRemoteStorageInProduction();
  if (r2Configured()) {
    await r2Write(storageKey, data, mimeType);
    return;
  }
  if (blobConfigured()) await vercelWrite(storageKey, data);
  try {
    await localWrite(storageKey, data);
  } catch (error) {
    if (!blobConfigured()) throw error;
  }
}

async function readBlobObject(storageKey: string): Promise<Buffer | null> {
  if (!blobConfigured()) return null;
  if (blobReaderForTests) {
    const found = await blobReaderForTests(storageKey);
    return found?.bytes ?? null;
  }
  const found = await vercelRead(storageKey);
  return found?.bytes ?? null;
}

async function statBlobObject(storageKey: string): Promise<ObjectStat | null> {
  if (!blobConfigured()) return null;
  if (blobStatterForTests) return blobStatterForTests(storageKey);
  return vercelStat(storageKey);
}

async function readStored(storageKey: string, options?: { skipR2?: boolean }): Promise<Buffer> {
  requireRemoteStorageInProduction();
  const key = assertStorageKey(storageKey);
  const r2 = r2Configured();
  if (r2 && !options?.skipR2) {
    const remote = await r2Read(key);
    if (remote) return remote;
  }
  if (r2) {
    const blob = await readBlobObject(key);
    if (blob) return blob;
    return localRead(key);
  }
  try {
    return await localRead(key);
  } catch (error) {
    const blob = await readBlobObject(key);
    if (!blob) throw error;
    return blob;
  }
}

export async function readUpload(storageKey: string): Promise<Buffer> {
  return readStored(storageKey);
}

/**
 * Signed-in attachment route. R2 objects redirect to the public URL or a presigned GET.
 * A legacy Blob object redirects to its public URL when the Blob token is set.
 * A key that is in neither store is missing. This does not copy or delete the file.
 */
export async function locateAttachment(
  storageKey: string,
  options: { filename: string; mimeType: string; download: boolean },
): Promise<LocatedAttachment> {
  requireRemoteStorageInProduction();
  const key = assertStorageKey(storageKey);
  if (r2Configured()) {
    const stat = await r2Stat(key);
    if (stat) {
      const config = r2Config();
      if (!config) throw new Error("Cloudflare R2 is not configured.");
      if (config.publicUrl && !options.download) {
        return { kind: "redirect", url: r2PublicObjectUrl(config.publicUrl, key) };
      }
      return { kind: "redirect", url: await r2PresignedGet(key, options) };
    }
  }
  const blob = await statBlobObject(key);
  if (blob?.url && !options.download) return { kind: "redirect", url: blob.url };
  if (blob) {
    const bytes = await readBlobObject(key);
    if (bytes) return { kind: "bytes", bytes };
  }
  const local = await localStat(key);
  if (!local) return { kind: "missing" };
  return { kind: "bytes", bytes: await localRead(key) };
}

export async function removeUpload(storageKey: string): Promise<void> {
  const key = assertStorageKey(storageKey);
  if (r2Configured()) {
    try {
      await r2Remove(key);
    } catch (error) {
      console.error(`Could not delete R2 object ${key}`, error);
    }
  }
  try {
    await localRemove(key);
  } catch {
    // A remote object may not have a local copy.
  }
  if (blobConfigured()) {
    try {
      await vercelRemove(key);
    } catch {
      // This object may live in R2, or Blob may not hold this key.
    }
  }
}

export async function statUpload(storageKey: string): Promise<ObjectStat | null> {
  const key = assertStorageKey(storageKey);
  if (r2Configured()) {
    const remote = await r2Stat(key);
    if (remote) return remote;
  }
  const blob = await statBlobObject(key);
  if (blob) return blob;
  return localStat(key);
}

/**
 * Direct-upload register and complete. When R2 is active the object must be in R2.
 * Legacy Blob and local objects stay visible through statUpload and readUpload.
 */
export async function statCompletedUpload(storageKey: string): Promise<ObjectStat | null> {
  if (r2Configured()) return r2Stat(storageKey);
  return statUpload(storageKey);
}

/** Where the client should PUT the file bytes. R2, then Vercel Blob, then local disk. */
export async function createDirectUpload(input: DirectUploadRequest): Promise<DirectUploadTarget> {
  requireRemoteStorageInProduction();
  assertStorageKey(input.storageKey);
  if (r2Configured()) return r2DirectTarget(input);
  if (blobConfigured()) return vercelDirectTarget(input);
  return localDirectTarget(input);
}

export function directBytesAcceptedLocally(): boolean {
  return !r2Configured() && !blobConfigured();
}
