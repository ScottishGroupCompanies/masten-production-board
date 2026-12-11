/** Shared by the server and the board UI. No Node built-ins. */

export const DIRECT_UPLOAD_MAX_BYTES = 500 * 1024 * 1024;
export const INLINE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"] as const;

export type UploadAction = "store" | "replace" | "skip";

/** What POST /api/intake/uploads and POST /api/uploads return. The client PUTs the bytes to `upload`. */
export type DirectUploadIssue = {
  action: UploadAction;
  storageKey: string;
  filename: string;
  mimeType: string;
  size: number;
  /** Signed grant. Present when the client should upload and then register. */
  token?: string;
  /** Public URL of the object after the PUT. Null when storage has no public URL (local disk). */
  url: string | null;
  reason?: string;
  upload?: {
    method: "PUT";
    url: string;
    headers: Record<string, string>;
  };
};
