/**
 * Object storage used by intake and the board.
 *
 * Callers ask for a direct upload, PUT the bytes to `url` with `headers`, then register the
 * storage key. They do not import a vendor SDK.
 *
 * The Vercel Blob driver returns a presigned PUT (client upload). A later Cloudflare R2 driver
 * can return a presigned PUT of its own from `createDirectUpload` without changing those callers.
 */
export type DirectUploadTarget = {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  /** Address that can be stored on the attachment. Null for drivers that are not publicly addressed. */
  publicUrl: string | null;
};

export type ObjectStat = {
  storageKey: string;
  byteSize: number;
  /** Empty when the driver cannot tell. PDF magic is reported as application/pdf. */
  mimeType: string;
  url: string | null;
};

export type DirectUploadRequest = {
  storageKey: string;
  mimeType: string;
  size: number;
  overwrite: boolean;
  /** Used by the local driver to build a same-app PUT URL. Ignored by remote drivers. */
  origin: string;
  /** Bearer grant the local PUT route checks. Remote drivers must not forward this. */
  authorization: string;
};
