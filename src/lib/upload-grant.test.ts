import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CardError } from "./board-types";
import { readUploadGrant, signUploadGrant } from "./upload-grant";

describe("upload grants", () => {
  test("round-trips a scoped token and rejects tampering", () => {
    const token = signUploadGrant({
      purpose: "intake",
      storageKey: "intake/card/file.jpg",
      filename: "file.jpg",
      mimeType: "image/jpeg",
      size: 42,
      cardId: null,
      trelloId: "abc",
    });
    const grant = readUploadGrant(token, "intake");
    assert.equal(grant.storageKey, "intake/card/file.jpg");
    assert.equal(grant.size, 42);
    assert.throws(
      () => readUploadGrant(token, "staff"),
      (error: unknown) => error instanceof CardError && error.message === "Upload token is invalid.",
    );
    const [body, sig] = token.split(".");
    assert.throws(
      () => readUploadGrant(`${body}.${sig.slice(0, -1)}a`, "intake"),
      (error: unknown) => error instanceof CardError,
    );
  });
});
