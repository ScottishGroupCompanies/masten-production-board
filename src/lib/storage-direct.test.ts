import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { requestOrigin } from "./request-origin";
import { storageKeyFromBlobUrl } from "./storage/keys";
import { blobUploadHeaders } from "./storage/vercel-blob";

process.env.BLOB_READ_WRITE_TOKEN = "";
delete process.env.R2_ACCOUNT_ID;
delete process.env.R2_ACCESS_KEY_ID;
delete process.env.R2_SECRET_ACCESS_KEY;
delete process.env.R2_BUCKET_NAME;
delete process.env.R2_PUBLIC_URL;

describe("storage direct upload", () => {
  test("reads a storage key back out of this store's public blob URL", () => {
    const url = "https://abc123.public.blob.vercel-storage.com/intake/card/my%20file.jpg";
    assert.equal(storageKeyFromBlobUrl(url, "abc123"), "intake/card/my file.jpg");
    assert.equal(storageKeyFromBlobUrl(url, "other"), null);
    assert.equal(storageKeyFromBlobUrl("https://files.example.com/my%20file.jpg", "abc123"), null);
    assert.equal(storageKeyFromBlobUrl("https://abc123.public.blob.vercel-storage.com/%2e%2e%2fsecret", "abc123"), null);
    assert.equal(storageKeyFromBlobUrl("https://abc123.public.blob.vercel-storage.com/foo:bar", "abc123"), null);
  });

  test("presigned PUT headers do not carry the read-write token", () => {
    const headers = blobUploadHeaders({
      storeId: "abc123",
      mimeType: "image/jpeg",
      overwrite: true,
      requestId: "abc123:1",
    });
    const joined = Object.values(headers).join(" ");
    assert.equal(joined.includes("vercel_blob_rw"), false);
    assert.equal(headers["x-vercel-blob-access"], "public");
    assert.equal(headers["x-content-type"], "image/jpeg");
    assert.equal(headers["x-allow-overwrite"], "1");
    assert.equal(headers["x-add-random-suffix"], "0");
    assert.equal(headers.authorization, undefined);
  });

  test("local mode returns a PUT on this app", async () => {
    const { createDirectUpload } = await import("./storage");
    const target = await createDirectUpload({
      storageKey: "intake/unit/file.jpg",
      mimeType: "image/jpeg",
      size: 3,
      overwrite: false,
      origin: "http://127.0.0.1:4471",
      authorization: "Bearer grant",
    });
    assert.equal(target.method, "PUT");
    assert.equal(target.url, "http://127.0.0.1:4471/api/intake/uploads/put");
    assert.equal(target.headers.authorization, "Bearer grant");
    assert.equal(target.headers["content-type"], "image/jpeg");
    assert.equal(target.publicUrl, null);
  });

  test("upload URL uses the host the client called", () => {
    const request = new Request("http://0.0.0.0:4471/api/intake/uploads", {
      headers: { host: "127.0.0.1:4471" },
    });
    assert.equal(requestOrigin(request), "http://127.0.0.1:4471");
    const forwarded = new Request("http://0.0.0.0:4471/api/intake/uploads", {
      headers: { host: "0.0.0.0:4471", "x-forwarded-host": "board.example.com", "x-forwarded-proto": "https" },
    });
    assert.equal(requestOrigin(forwarded), "https://board.example.com");
  });
});
