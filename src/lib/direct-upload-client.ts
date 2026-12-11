import { DIRECT_UPLOAD_MAX_BYTES, type DirectUploadIssue } from "./attachment-types";

type UploadBody = { name: string; size: number; type: string; body: BodyInit };

export async function runDirectUpload(options: {
  issueUrl: string;
  completeUrl: string;
  issueBody: Record<string, unknown>;
  file: UploadBody;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!Number.isSafeInteger(options.file.size) || options.file.size <= 0) {
    return { ok: false, error: "File is empty." };
  }
  if (options.file.size > DIRECT_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "Files must be 500 MB or smaller." };
  }
  const headers = { "content-type": "application/json", ...options.headers };
  let issued: Response;
  try {
    issued = await fetchImpl(options.issueUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(options.issueBody),
    });
  } catch {
    return { ok: false, error: "Could not upload." };
  }
  const target = (await readJson(issued)) as Partial<DirectUploadIssue> & { error?: string };
  if (!issued.ok) return { ok: false, error: target.error || "Could not upload." };
  if (target.action === "skip") return { ok: true };
  if (!target.upload?.url || !target.token) return { ok: false, error: "Upload target was incomplete." };
  let stored: Response;
  try {
    stored = await fetchImpl(target.upload.url, {
      method: target.upload.method || "PUT",
      headers: target.upload.headers,
      body: options.file.body,
    });
  } catch {
    return { ok: false, error: "Could not store the file." };
  }
  if (!stored.ok) return { ok: false, error: "Could not store the file." };
  let done: Response;
  try {
    done = await fetchImpl(options.completeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ token: target.token }),
    });
  } catch {
    return { ok: false, error: "Could not attach the file." };
  }
  const result = (await readJson(done)) as { error?: string };
  if (!done.ok) return { ok: false, error: result.error || "Could not attach the file." };
  return { ok: true };
}

export function uploadBoardFile(
  cardId: string,
  kind: "pdf" | "photo",
  file: UploadBody,
  fetchImpl?: typeof fetch,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return runDirectUpload({
    issueUrl: "/api/uploads",
    completeUrl: "/api/uploads/complete",
    issueBody: {
      cardId,
      filename: file.name,
      size: file.size,
      mimeType: file.type || (kind === "pdf" ? "application/pdf" : ""),
      kind,
    },
    file,
    fetchImpl,
  });
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // The storage host may return an empty body.
  }
  return {};
}
