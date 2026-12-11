import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import type { DirectUploadRequest, DirectUploadTarget, ObjectStat } from "./types";
import { assertStorageKey } from "./keys";

const root = path.join(process.cwd(), "data", "uploads");

function fullPath(storageKey: string): string {
  const key = assertStorageKey(storageKey);
  const resolved = path.resolve(root, key);
  const base = path.resolve(root);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    throw new Error("Invalid storage key");
  }
  return resolved;
}

export async function localWrite(storageKey: string, data: Buffer): Promise<void> {
  const file = fullPath(storageKey);
  const temporary = `${file}.${randomUUID()}.uploading`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(temporary, data);
  await fs.rename(temporary, file);
}

export async function localRead(storageKey: string): Promise<Buffer> {
  return fs.readFile(fullPath(storageKey));
}

export async function localRemove(storageKey: string): Promise<void> {
  const file = fullPath(storageKey);
  await fs.rm(file, { force: true });
  await fs.rmdir(path.dirname(file)).catch(() => undefined);
}

export async function localStat(storageKey: string): Promise<ObjectStat | null> {
  try {
    const file = fullPath(storageKey);
    const info = await fs.stat(file);
    if (!info.isFile()) return null;
    const header = Buffer.alloc(5);
    const handle = await fs.open(file, "r");
    try {
      await handle.read(header, 0, 5, 0);
    } finally {
      await handle.close();
    }
    const mimeType = header.toString("latin1").startsWith("%PDF-") ? "application/pdf" : "";
    return { storageKey: assertStorageKey(storageKey), byteSize: info.size, mimeType, url: null };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw error;
  }
}

export function localDirectTarget(input: DirectUploadRequest): DirectUploadTarget {
  const origin = input.origin.replace(/\/$/, "");
  return {
    method: "PUT",
    url: `${origin}/api/intake/uploads/put`,
    headers: {
      authorization: input.authorization,
      "content-type": input.mimeType,
    },
    publicUrl: null,
  };
}
