import { CardError } from "@/lib/board-types";
import { intakeError } from "@/lib/http";
import { directBytesAcceptedLocally } from "@/lib/storage";
import { localWrite } from "@/lib/storage/local";
import { readUploadGrant } from "@/lib/upload-grant";

/**
 * Local-disk receiver for direct uploads. Production with Vercel Blob never issues this URL.
 * The upload grant in Authorization is the credential. Clerk does not run on /api/intake.
 */
export async function PUT(request: Request) {
  if (!directBytesAcceptedLocally()) {
    return Response.json(
      { error: "Upload bytes go straight to storage. Use the URL from POST /api/intake/uploads." },
      { status: 404 },
    );
  }
  try {
    const header = request.headers.get("authorization") ?? "";
    const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const grant = readUploadGrant(token);
    const advertised = request.headers.get("content-length");
    if (advertised !== null && advertised !== "" && Number(advertised) !== grant.size) {
      throw new CardError("Upload size does not match.");
    }
    const reader = request.body?.getReader();
    if (!reader) throw new CardError("File is empty.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > grant.size) {
        await reader.cancel();
        throw new CardError("Upload size does not match.");
      }
      chunks.push(value);
    }
    if (total !== grant.size) throw new CardError("Upload size does not match.");
    await localWrite(grant.storageKey, Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof CardError && error.message === "Upload token is invalid.") {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (error instanceof CardError && error.message === "Upload token has expired.") {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    return intakeError(error);
  }
}
