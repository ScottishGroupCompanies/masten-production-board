import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DIRECT_UPLOAD_MAX_BYTES, INLINE_UPLOAD_MAX_BYTES } from "./attachment-types";
import { acceptedStoredMime, assertDirectUpload, describeAttachment } from "./attachment-policy";
import { CardError } from "./board-types";

describe("attachment policy", () => {
  test("keeps the small-file cap and allows direct uploads up to 500 MB", () => {
    assert.equal(INLINE_UPLOAD_MAX_BYTES, 20 * 1024 * 1024);
    assert.equal(DIRECT_UPLOAD_MAX_BYTES, 500 * 1024 * 1024);
    assert.deepEqual(describeAttachment({ filename: "Scan.PDF", mimeType: "application/pdf" }), {
      filename: "Scan.PDF",
      mimeType: "application/pdf",
    });
    assert.deepEqual(describeAttachment({ filename: "photo.JPG", mimeType: "" }), {
      filename: "photo.JPG",
      mimeType: "image/jpeg",
    });
    assert.throws(
      () => assertDirectUpload({ filename: "notes.txt", mimeType: "text/plain", size: 12 }),
      (error: unknown) => error instanceof CardError && /PDF or an image/.test(error.message),
    );
    assert.throws(
      () => assertDirectUpload({ filename: "big.jpg", mimeType: "image/jpeg", size: DIRECT_UPLOAD_MAX_BYTES + 1 }),
      (error: unknown) => error instanceof CardError && /500 MB/.test(error.message),
    );
    assert.throws(
      () => assertDirectUpload({ filename: "page.pdf", mimeType: "application/pdf", size: 20, kind: "photo" }),
      (error: unknown) => error instanceof CardError && /photo/.test(error.message),
    );
  });

  test("rejects a PDF that is not a PDF on disk and accepts a matching image", () => {
    assert.throws(
      () => acceptedStoredMime("order.pdf", "application/pdf", ""),
      (error: unknown) => error instanceof CardError && error.message === "File is not a PDF.",
    );
    assert.deepEqual(acceptedStoredMime("order.pdf", "application/pdf", "application/pdf"), {
      filename: "order.pdf",
      mimeType: "application/pdf",
    });
    assert.deepEqual(acceptedStoredMime("shot.jpg", "image/jpeg", ""), {
      filename: "shot.jpg",
      mimeType: "image/jpeg",
    });
    assert.throws(
      () => acceptedStoredMime("shot.jpg", "image/jpeg", "image/png"),
      (error: unknown) => error instanceof CardError && /does not match/.test(error.message),
    );
  });
});
