import { authorizeIntake, intakeError } from "@/lib/http";
import { importHistory, type ImportFile } from "@/lib/history-import";
import { ensureDatabase } from "@/lib/seed";

function withDryRun(body: unknown, flag: string | null): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  if (flag !== "1" && flag !== "true") return body;
  return { ...body, dryRun: true };
}

export async function POST(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const payload = form.get("payload");
      if (typeof payload !== "string" || !payload.trim()) {
        return Response.json({ error: "Put the JSON import in the payload field." }, { status: 400 });
      }
      let body: unknown;
      try {
        body = JSON.parse(payload);
      } catch {
        return Response.json({ error: "payload is not JSON." }, { status: 400 });
      }
      const flag = form.get("dryRun");
      body = withDryRun(body, typeof flag === "string" ? flag : null);
      const files = new Map<string, ImportFile>();
      for (const [key, value] of form.entries()) {
        if (!(value instanceof File) || key === "payload") continue;
        files.set(key, {
          filename: value.name,
          mimeType: value.type || "application/octet-stream",
          bytes: Buffer.from(await value.arrayBuffer()),
        });
      }
      return Response.json(await importHistory(body, { files }));
    }
    const url = new URL(request.url);
    const body = withDryRun(await request.json(), url.searchParams.get("dryRun"));
    return Response.json(await importHistory(body));
  } catch (error) {
    return intakeError(error);
  }
}
