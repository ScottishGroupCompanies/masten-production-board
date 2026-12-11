import { acceptedStoredMime } from "@/lib/attachment-policy";
import { canEditBoard } from "@/lib/access";
import { requireApiUser } from "@/lib/auth";
import { CardError } from "@/lib/board-types";
import { intakeError } from "@/lib/http";
import { ensureDatabase } from "@/lib/seed";
import { statCompletedUpload } from "@/lib/storage";
import { readUploadGrant } from "@/lib/upload-grant";
import * as writes from "@/lib/writes";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (!canEditBoard(user.role)) {
    return Response.json({ error: "Full access is required to upload files." }, { status: 403 });
  }
  try {
    await ensureDatabase();
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new CardError("Send a JSON object.");
    const token = text((body as Record<string, unknown>).token);
    if (!token) throw new CardError("Upload token is invalid.");
    const grant = readUploadGrant(token, "staff");
    if (!grant.cardId) throw new CardError("Upload token is invalid.");
    const stat = await statCompletedUpload(grant.storageKey);
    if (!stat || stat.byteSize !== grant.size) throw new CardError("Upload was not finished.");
    const described = acceptedStoredMime(grant.filename, grant.mimeType, stat.mimeType);
    await writes.registerStoredFile(
      grant.cardId,
      { filename: described.filename, mimeType: described.mimeType, byteSize: stat.byteSize, storageKey: grant.storageKey },
      { name: user.name, userId: user.id },
      { pdfOnly: grant.mimeType === "application/pdf" },
    );
    return Response.json({ ok: true, cardId: grant.cardId, storageKey: grant.storageKey, filename: described.filename });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Send a JSON body." }, { status: 400 });
    return intakeError(error);
  }
}
