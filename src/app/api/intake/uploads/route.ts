import { CardError } from "@/lib/board-types";
import { issueUploadTarget, planIntakeUpload } from "@/lib/direct-upload";
import { authorizeIntake, intakeError } from "@/lib/http";
import { requestOrigin } from "@/lib/request-origin";
import { ensureDatabase } from "@/lib/seed";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sizeOf(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return Number.NaN;
}

export async function POST(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new CardError("Send a JSON object.");
    const record = body as Record<string, unknown>;
    const plan = await planIntakeUpload({
      filename: text(record.filename),
      mimeType: text(record.mimeType),
      size: sizeOf(record.size),
      cardId: text(record.cardId) || undefined,
      trelloId: text(record.trelloId) || undefined,
    });
    return Response.json(await issueUploadTarget(plan, requestOrigin(request), "intake"));
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Send a JSON body." }, { status: 400 });
    return intakeError(error);
  }
}
