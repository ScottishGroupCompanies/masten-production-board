import { acceptedStoredMime } from "@/lib/attachment-policy";
import { CardError } from "@/lib/board-types";
import { authorizeIntake, intakeError } from "@/lib/http";
import { registerImportedAttachment } from "@/lib/history-import";
import { ensureDatabase } from "@/lib/seed";
import { statCompletedUpload } from "@/lib/storage";
import { readUploadGrant } from "@/lib/upload-grant";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new CardError("Send a JSON object.");
    const record = body as Record<string, unknown>;
    const token = text(record.token);
    if (token) {
      const grant = readUploadGrant(token, "intake");
      const stat = await statCompletedUpload(grant.storageKey);
      if (!stat || stat.byteSize !== grant.size) throw new CardError("Upload was not finished.");
      acceptedStoredMime(grant.filename, grant.mimeType, stat.mimeType);
      const registered = await registerImportedAttachment({
        cardId: grant.cardId ?? undefined,
        trelloId: grant.trelloId ?? undefined,
        attachment: { filename: grant.filename, mimeType: grant.mimeType, storageKey: grant.storageKey },
      });
      if (registered.plan.action === "error") throw new CardError(registered.plan.error || "Attachment could not be stored.");
      return Response.json({ cardId: registered.cardId, storageKey: grant.storageKey, ...registered.plan });
    }
    const storageKey = text(record.storageKey);
    const filename = text(record.filename);
    if (!storageKey || !filename) throw new CardError("Provide a storageKey and a filename, or an upload token.");
    const registered = await registerImportedAttachment({
      cardId: text(record.cardId) || undefined,
      trelloId: text(record.trelloId) || undefined,
      attachment: { filename, mimeType: text(record.mimeType), storageKey },
    });
    if (registered.plan.action === "error") throw new CardError(registered.plan.error || "Attachment could not be stored.");
    return Response.json({ cardId: registered.cardId, storageKey, ...registered.plan });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Send a JSON body." }, { status: 400 });
    return intakeError(error);
  }
}
