/** A stored file is order paperwork when it is typed or named as a PDF. Photos are not. */
export function isStoredPdf(file: { filename: string; mimeType: string }): boolean {
  const mime = file.mimeType.trim().toLowerCase();
  if (mime === "application/pdf" || mime === "application/x-pdf") return true;
  return file.filename.toLowerCase().endsWith(".pdf");
}

export type StoredAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  storageKey: string;
};

/** PDFs already on the card. Images stay off this list so a new order PDF does not remove them. */
export function previousOrderPdfs<T extends { filename: string; mimeType: string }>(files: T[]): T[] {
  return files.filter((file) => isStoredPdf(file));
}
