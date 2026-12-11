import path from "path";
import { DIRECT_UPLOAD_MAX_BYTES, IMAGE_MIME_TYPES, INLINE_UPLOAD_MAX_BYTES } from "./attachment-types";
import { CardError } from "./board-types";
import { pdfFilename } from "./pdf";
import { safeFilename } from "./storage/keys";

export { DIRECT_UPLOAD_MAX_BYTES, INLINE_UPLOAD_MAX_BYTES };

export const IMAGE_MIME = new Set<string>(IMAGE_MIME_TYPES);
export const INLINE_MIME = new Set<string>(["application/pdf", ...IMAGE_MIME_TYPES]);

const EXTENSION_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

export function resolveDeclaredMime(filename: string, mimeType: string): string {
  const mime = mimeType.trim().toLowerCase();
  if (mime === "image/jpg") return "image/jpeg";
  if (mime && mime !== "application/octet-stream" && mime !== "binary/octet-stream") return mime;
  const fromName = EXTENSION_MIME[path.extname(filename).toLowerCase()];
  return fromName ?? mime;
}

/** PDF or image. A PDF name is normalized to end in .pdf. An image mime wins over a .pdf name. */
export function describeAttachment(input: { filename: string; mimeType: string }): { filename: string; mimeType: string } {
  const filename = safeFilename(input.filename || "attachment");
  const mime = resolveDeclaredMime(filename, input.mimeType || "");
  if (IMAGE_MIME.has(mime)) return { filename, mimeType: mime };
  if (mime === "application/pdf" || mime === "application/x-pdf" || filename.toLowerCase().endsWith(".pdf")) {
    return { filename: pdfFilename(filename), mimeType: "application/pdf" };
  }
  throw new CardError("Attach a PDF or an image. PDFs are stored the same way as order PDFs.");
}

export function assertDirectUpload(input: {
  filename: string;
  mimeType: string;
  size: number;
  kind?: "pdf" | "photo";
}): { filename: string; mimeType: string } {
  if (!Number.isSafeInteger(input.size) || input.size <= 0) throw new CardError("File is empty.");
  if (input.size > DIRECT_UPLOAD_MAX_BYTES) throw new CardError("Files must be 500 MB or smaller.");
  const described = describeAttachment(input);
  if (input.kind === "pdf" && described.mimeType !== "application/pdf") throw new CardError("Choose a PDF file (.pdf).");
  if (input.kind === "photo" && !described.mimeType.startsWith("image/")) throw new CardError("Attach a photo.");
  return described;
}

/**
 * Declared type has to match what storage actually has.
 * An empty actual type is allowed for images (local disk does not store a mime).
 * A PDF on local disk must start with the PDF header, which stat reports as application/pdf.
 */
export function acceptedStoredMime(
  filename: string,
  declaredMime: string,
  actualMime: string,
): { filename: string; mimeType: string } {
  const described = describeAttachment({ filename, mimeType: declaredMime || actualMime });
  const actual = (actualMime.split(";")[0] ?? "").trim().toLowerCase().replace("image/jpg", "image/jpeg");
  if (!actual || actual === "application/octet-stream" || actual === "binary/octet-stream") {
    if (described.mimeType === "application/pdf" && actual === "") throw new CardError("File is not a PDF.");
    return described;
  }
  if (actual === "application/x-pdf" && described.mimeType === "application/pdf") return described;
  if (actual !== described.mimeType) throw new CardError("Uploaded file type does not match.");
  return described;
}
