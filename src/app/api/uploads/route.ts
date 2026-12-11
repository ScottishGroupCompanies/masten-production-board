import { canEditBoard } from "@/lib/access";
import { requireApiUser } from "@/lib/auth";
import { CardError } from "@/lib/board-types";
import { issueUploadTarget, planStaffUpload } from "@/lib/direct-upload";
import { intakeError } from "@/lib/http";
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
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (!canEditBoard(user.role)) {
    return Response.json({ error: "Full access is required to upload files." }, { status: 403 });
  }
  try {
    await ensureDatabase();
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new CardError("Send a JSON object.");
    const record = body as Record<string, unknown>;
    const kind = text(record.kind);
    if (kind !== "pdf" && kind !== "photo") throw new CardError("Choose a PDF or a photo.");
    const plan = await planStaffUpload({
      cardId: text(record.cardId),
      filename: text(record.filename),
      mimeType: text(record.mimeType),
      size: sizeOf(record.size),
      kind,
    });
    return Response.json(await issueUploadTarget(plan, requestOrigin(request), "staff"));
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Send a JSON body." }, { status: 400 });
    return intakeError(error);
  }
}
