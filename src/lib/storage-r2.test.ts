import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { assertProductionConfig } from "./config";
import {
  createDirectUpload,
  directBytesAcceptedLocally,
  locateAttachment,
  readUpload,
  removeUpload,
  saveUpload,
  setBlobReaderForTests,
  statCompletedUpload,
  statUpload,
} from "./storage";
import { R2_GET_EXPIRES_SECONDS, R2_PUT_EXPIRES_SECONDS, setR2SendForTests, type R2Command } from "./storage/r2";
import { r2Config } from "./storage/r2-config";

const ENV_KEYS = [
  "NODE_ENV",
  "NEXT_PHASE",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_D1_DATABASE_ID",
  "CLOUDFLARE_D1_API_TOKEN",
  "DATABASE_URL",
  "DATABASE_AUTH_TOKEN",
  "INTAKE_API_KEY",
  "BLOB_READ_WRITE_TOKEN",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_PUBLIC_URL",
] as const;

const ACCOUNT = "abc123def456abc123def456abc123de";
const SECRET = "r2-secret-do-not-leak";
const env = process.env as Record<string, string | undefined>;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, env[key]]));

function restoreEnv() {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  setR2SendForTests(null);
  setBlobReaderForTests(null);
}

function clearStorageEnv() {
  for (const key of ENV_KEYS) delete env[key];
}

function useR2(publicUrl?: string) {
  clearStorageEnv();
  env.R2_ACCOUNT_ID = ACCOUNT;
  env.R2_ACCESS_KEY_ID = "r2-access-key-example";
  env.R2_SECRET_ACCESS_KEY = SECRET;
  env.R2_BUCKET_NAME = "masten-attachments";
  if (publicUrl) env.R2_PUBLIC_URL = publicUrl;
}

type Stored = { body: Buffer; type: string };

function memoryR2() {
  const objects = new Map<string, Stored>();
  const calls: string[] = [];
  setR2SendForTests(async (command: R2Command) => {
    const name = command.constructor.name;
    calls.push(name);
    const key = String(command.input.Key ?? "");
    if (name === "PutObjectCommand") {
      const body = command.input.Body;
      const bytes = Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(body as Uint8Array);
      objects.set(key, { body: bytes, type: String(command.input.ContentType ?? "") });
      return {};
    }
    const found = objects.get(key);
    if (name === "HeadObjectCommand" || name === "GetObjectCommand") {
      if (!found) {
        const error = new Error("not found");
        error.name = name === "HeadObjectCommand" ? "NotFound" : "NoSuchKey";
        throw error;
      }
      if (name === "HeadObjectCommand") return { ContentLength: found.body.length, ContentType: found.type };
      return { Body: { transformToByteArray: async () => Uint8Array.from(found.body) } };
    }
    if (name === "DeleteObjectCommand") {
      objects.delete(key);
      return {};
    }
    throw new Error(`Unexpected R2 command ${name}`);
  });
  return { objects, calls };
}

describe("R2 storage driver", { concurrency: 1 }, () => {
  afterEach(() => {
    restoreEnv();
  });

  test("presigned PUT targets R2 with Content-Type and a 15 to 30 minute expiry", async () => {
    useR2();
    const target = await createDirectUpload({
      storageKey: "intake/card/my file.jpg",
      mimeType: "image/jpeg",
      size: 12,
      overwrite: true,
      origin: "http://127.0.0.1:4471",
      authorization: "Bearer super-secret-grant",
    });
    assert.equal(target.method, "PUT");
    assert.equal(target.publicUrl, null);
    assert.equal(target.headers["content-type"], "image/jpeg");
    assert.equal(target.headers.authorization, undefined);
    assert.equal(directBytesAcceptedLocally(), false);
    const url = new URL(target.url);
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, `${ACCOUNT}.r2.cloudflarestorage.com`);
    assert.equal(decodeURIComponent(url.pathname), "/masten-attachments/intake/card/my file.jpg");
    const expires = Number(url.searchParams.get("X-Amz-Expires"));
    assert.equal(expires, R2_PUT_EXPIRES_SECONDS);
    assert.ok(expires >= 15 * 60 && expires <= 30 * 60);
    assert.equal(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
    const signed = url.searchParams.get("X-Amz-SignedHeaders") ?? "";
    assert.equal(signed.includes("content-type"), true);
    assert.equal(signed.includes("checksum"), false);
    assert.ok(url.searchParams.get("X-Amz-Signature"));
    const joined = `${target.url} ${JSON.stringify(target.headers)}`;
    assert.equal(joined.includes(SECRET), false);
    assert.equal(joined.includes("super-secret-grant"), false);
    for (const key of url.searchParams.keys()) assert.equal(key.toLowerCase().includes("checksum"), false);
  });

  test("returns the public object URL when R2_PUBLIC_URL is set", async () => {
    useR2("https://files.example.com/board/");
    const target = await createDirectUpload({
      storageKey: "intake/card/my file.jpg",
      mimeType: "image/jpeg",
      size: 4,
      overwrite: false,
      origin: "http://127.0.0.1:4471",
      authorization: "Bearer grant",
    });
    assert.equal(target.publicUrl, "https://files.example.com/board/intake/card/my%20file.jpg");
    assert.equal(target.headers.authorization, undefined);
  });

  test("HeadObject verifies a finished upload and records the stored key", async () => {
    useR2();
    const memory = memoryR2();
    await saveUpload("cards/1/photo.png", Buffer.from("png-bytes"), "image/png");
    const stat = await statCompletedUpload("cards/1/photo.png");
    assert.equal(stat?.storageKey, "cards/1/photo.png");
    assert.equal(stat?.byteSize, 9);
    assert.equal(stat?.mimeType, "image/png");
    assert.equal(stat?.url, null);
    assert.equal(memory.calls.includes("PutObjectCommand"), true);
    assert.equal(memory.calls.includes("HeadObjectCommand"), true);
    assert.equal(await statCompletedUpload("cards/1/missing.png"), null);
    memory.objects.set("cards/1/typed.jpg", { body: Buffer.from("abcd"), type: "image/jpeg; charset=binary" });
    const typed = await statCompletedUpload("cards/1/typed.jpg");
    assert.equal(typed?.mimeType, "image/jpeg");
    assert.equal(typed?.byteSize, 4);
  });

  test("reads an R2 object and falls back to a legacy Vercel Blob object", async () => {
    useR2();
    env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_abc123_example";
    memoryR2();
    await saveUpload("cards/new/photo.jpg", Buffer.from("new-r2"), "image/jpeg");
    let blobReads = 0;
    setBlobReaderForTests(
      async (key) => {
        blobReads += 1;
        if (key === "cards/legacy/order.pdf") return { bytes: Buffer.from("%PDF-1.4 legacy") };
        return null;
      },
      async (key) => {
        if (key !== "cards/legacy/order.pdf") return null;
        return {
          storageKey: key,
          byteSize: Buffer.byteLength("%PDF-1.4 legacy"),
          mimeType: "application/pdf",
          url: "https://abc123.public.blob.vercel-storage.com/cards/legacy/order.pdf",
        };
      },
    );
    assert.equal((await readUpload("cards/new/photo.jpg")).toString(), "new-r2");
    assert.equal(blobReads, 0);
    assert.equal((await readUpload("cards/legacy/order.pdf")).toString(), "%PDF-1.4 legacy");
    assert.equal(blobReads, 1);
    const legacy = await statUpload("cards/legacy/order.pdf");
    assert.equal(legacy?.byteSize, Buffer.byteLength("%PDF-1.4 legacy"));
    assert.equal(legacy?.mimeType, "application/pdf");
    assert.equal(await statCompletedUpload("cards/legacy/order.pdf"), null);
    const opened = await locateAttachment("cards/legacy/order.pdf", {
      filename: "order.pdf",
      mimeType: "application/pdf",
      download: false,
    });
    assert.deepEqual(opened, {
      kind: "redirect",
      url: "https://abc123.public.blob.vercel-storage.com/cards/legacy/order.pdf",
    });
    const missing = await locateAttachment("cards/legacy/absent.pdf", {
      filename: "absent.pdf",
      mimeType: "application/pdf",
      download: false,
    });
    assert.deepEqual(missing, { kind: "missing" });
  });

  test("redirects an R2 download to a presigned GET when R2_PUBLIC_URL is unset", async () => {
    useR2();
    memoryR2();
    await saveUpload("cards/1/photo.png", Buffer.from("12345678"), "image/png");
    const opened = await locateAttachment("cards/1/photo.png", {
      filename: "shop photo.png",
      mimeType: "image/png",
      download: true,
    });
    assert.equal(opened.kind, "redirect");
    if (opened.kind !== "redirect") return;
    const url = new URL(opened.url);
    assert.equal(url.hostname, `${ACCOUNT}.r2.cloudflarestorage.com`);
    assert.equal(Number(url.searchParams.get("X-Amz-Expires")), R2_GET_EXPIRES_SECONDS);
    const disposition = url.searchParams.get("response-content-disposition") ?? "";
    assert.match(disposition, /attachment/);
    assert.match(disposition, /shop photo\.png/);
    assert.equal(opened.url.includes(SECRET), false);
  });

  test("redirects an inline R2 read to R2_PUBLIC_URL when it is set", async () => {
    useR2("https://files.example.com");
    memoryR2();
    await saveUpload("cards/1/photo.png", Buffer.from("12345678"), "image/png");
    const opened = await locateAttachment("cards/1/photo.png", {
      filename: "photo.png",
      mimeType: "image/png",
      download: false,
    });
    assert.deepEqual(opened, { kind: "redirect", url: "https://files.example.com/cards/1/photo.png" });
    const download = await locateAttachment("cards/1/photo.png", {
      filename: "photo.png",
      mimeType: "image/png",
      download: true,
    });
    assert.equal(download.kind, "redirect");
    if (download.kind !== "redirect") return;
    const downloadUrl = new URL(download.url);
    assert.equal(downloadUrl.hostname, `${ACCOUNT}.r2.cloudflarestorage.com`);
    assert.match(downloadUrl.searchParams.get("response-content-disposition") ?? "", /attachment/);
    assert.equal(download.url.includes(SECRET), false);
  });

  test("falls back to the local driver when R2 variables are absent", async () => {
    clearStorageEnv();
    env.BLOB_READ_WRITE_TOKEN = "";
    assert.equal(r2Config(), null);
    assert.equal(directBytesAcceptedLocally(), true);
    const target = await createDirectUpload({
      storageKey: "intake/unit/file.jpg",
      mimeType: "image/jpeg",
      size: 3,
      overwrite: false,
      origin: "http://127.0.0.1:4471",
      authorization: "Bearer grant",
    });
    assert.equal(target.url, "http://127.0.0.1:4471/api/intake/uploads/put");
    assert.equal(target.headers.authorization, "Bearer grant");
    assert.equal(target.publicUrl, null);
    const bytes = Buffer.from("abc");
    await saveUpload("intake/unit/file.jpg", bytes, "image/jpeg");
    try {
      assert.equal((await readUpload("intake/unit/file.jpg")).equals(bytes), true);
    } finally {
      await removeUpload("intake/unit/file.jpg");
    }
  });

  test("rejects a partial R2 configuration and a non-http public URL", () => {
    clearStorageEnv();
    env.R2_ACCOUNT_ID = ACCOUNT;
    assert.throws(() => r2Config(), /R2_BUCKET_NAME/);
    useR2();
    env.R2_PUBLIC_URL = "javascript:alert(1)";
    assert.throws(() => r2Config(), /R2_PUBLIC_URL/);
  });

  test("rejects a storage key that escapes the bucket", async () => {
    useR2();
    await assert.rejects(
      () =>
        createDirectUpload({
          storageKey: "../secret",
          mimeType: "image/jpeg",
          size: 3,
          overwrite: false,
          origin: "http://127.0.0.1:4471",
          authorization: "Bearer grant",
        }),
      /Invalid storage key/,
    );
  });

  test("delete removes the R2 object without a Blob token", async () => {
    useR2();
    const memory = memoryR2();
    await saveUpload("cards/1/photo.png", Buffer.from("1234"), "image/png");
    await removeUpload("cards/1/photo.png");
    assert.equal(memory.objects.has("cards/1/photo.png"), false);
    assert.equal(memory.calls.includes("DeleteObjectCommand"), true);
    setR2SendForTests(async () => {
      const error = new Error("missing");
      error.name = "NotFound";
      throw error;
    });
    await removeUpload("cards/legacy/file.png");
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args[0]);
    };
    try {
      setR2SendForTests(async () => {
        throw new Error("r2 down");
      });
      await removeUpload("cards/1/photo.png");
      assert.equal(errors.length, 1);
    } finally {
      console.error = original;
    }
  });

  test("production accepts R2 without a Blob token and still accepts Blob alone", () => {
    clearStorageEnv();
    env.NODE_ENV = "production";
    env.CLOUDFLARE_ACCOUNT_ID = "account";
    env.CLOUDFLARE_D1_DATABASE_ID = "database";
    env.CLOUDFLARE_D1_API_TOKEN = "token";
    env.INTAKE_API_KEY = "intake-key";
    env.R2_ACCOUNT_ID = ACCOUNT;
    env.R2_ACCESS_KEY_ID = "r2-access-key-example";
    env.R2_SECRET_ACCESS_KEY = SECRET;
    env.R2_BUCKET_NAME = "masten-attachments";
    assert.doesNotThrow(() => assertProductionConfig());
    delete env.R2_ACCOUNT_ID;
    delete env.R2_ACCESS_KEY_ID;
    delete env.R2_SECRET_ACCESS_KEY;
    delete env.R2_BUCKET_NAME;
    assert.throws(() => assertProductionConfig(), /BLOB_READ_WRITE_TOKEN/);
    env.BLOB_READ_WRITE_TOKEN = "blob-token";
    assert.doesNotThrow(() => assertProductionConfig());
  });
});
