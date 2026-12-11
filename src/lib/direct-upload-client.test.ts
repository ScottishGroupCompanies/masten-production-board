import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uploadBoardFile } from "./direct-upload-client";

describe("board direct upload", () => {
  test("issues a target, PUTs the bytes, then registers", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/uploads") {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.cardId, "card-1");
        assert.equal(body.kind, "photo");
        assert.equal(body.size, 4);
        return Response.json({
          action: "store",
          token: "grant",
          storageKey: "card-1/file.jpg",
          filename: "file.jpg",
          mimeType: "image/jpeg",
          size: 4,
          url: "https://storage.example/file.jpg",
          upload: { method: "PUT", url: "https://storage.example/put", headers: { "x-content-type": "image/jpeg" } },
        });
      }
      if (url === "https://storage.example/put") {
        assert.equal(init?.body, "data");
        assert.equal(new Headers(init?.headers).get("x-content-type"), "image/jpeg");
        return new Response(null, { status: 200 });
      }
      if (url === "/api/uploads/complete") {
        assert.equal(JSON.parse(String(init?.body)).token, "grant");
        return Response.json({ ok: true });
      }
      return new Response("missing", { status: 500 });
    };
    const result = await uploadBoardFile("card-1", "photo", { name: "file.jpg", size: 4, type: "image/jpeg", body: "data" }, fetchImpl);
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, [
      "POST /api/uploads",
      "PUT https://storage.example/put",
      "POST /api/uploads/complete",
    ]);
  });

  test("stops before the network when the file is too large", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response(null, { status: 500 });
    };
    const result = await uploadBoardFile(
      "card-1",
      "photo",
      { name: "huge.jpg", size: 500 * 1024 * 1024 + 1, type: "image/jpeg", body: "x" },
      fetchImpl,
    );
    assert.equal(result.ok, false);
    assert.equal(called, false);
  });
});
