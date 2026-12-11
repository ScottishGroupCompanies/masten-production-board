import type { DirectUploadRequest, DirectUploadTarget, ObjectStat } from "./types";
import { assertStorageKey } from "./keys";
import { r2Config, r2Endpoint, r2PublicObjectUrl, type R2Config } from "./r2-config";

/** Browser and script PUTs must finish within this window. */
export const R2_PUT_EXPIRES_SECONDS = 20 * 60;
/** Attachment redirects use a short-lived GET. */
export const R2_GET_EXPIRES_SECONDS = 15 * 60;

export type R2Command = { input: Record<string, unknown> };

type SendFn = (command: R2Command) => Promise<unknown>;

let sendForTests: SendFn | null = null;

/** Replaces the S3 client send used by Head, Get, Put, and Delete. Presigning stays real. */
export function setR2SendForTests(send: SendFn | null): void {
  sendForTests = send;
}

type HeadResult = { ContentLength?: number; ContentType?: string };
type GetResult = { Body?: { transformToByteArray?: () => Promise<Uint8Array> } };

function requiredConfig(): R2Config {
  const config = r2Config();
  if (!config) throw new Error("Cloudflare R2 is not configured.");
  return config;
}

function clientOptions(config: R2Config) {
  return {
    region: "auto",
    endpoint: r2Endpoint(config.accountId),
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: true,
    // R2 rejects the default flexible checksum headers. Sign Content-Type only.
    requestChecksumCalculation: "WHEN_REQUIRED" as const,
    responseChecksumValidation: "WHEN_REQUIRED" as const,
  };
}

function isMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  if (name === "NotFound" || name === "NoSuchKey" || name === "NotFoundError") return true;
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return status === 404;
}

function assertPresignedUrl(url: string, accountId: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const endpointHost = `${accountId.toLowerCase()}.r2.cloudflarestorage.com`;
  if (parsed.protocol !== "https:" || (host !== endpointHost && !host.endsWith(`.${endpointHost}`))) {
    throw new Error("Presigned R2 URL did not use the Cloudflare R2 endpoint.");
  }
  return url;
}

function mimeOf(value: string | undefined): string {
  return value?.split(";")[0]?.trim() || "";
}

async function loadS3() {
  return import("@aws-sdk/client-s3");
}

async function send<T>(config: R2Config, command: object): Promise<T> {
  if (sendForTests) return (await sendForTests(command as R2Command)) as T;
  const { S3Client } = await loadS3();
  const client = new S3Client(clientOptions(config));
  try {
    return (await client.send(command as never)) as T;
  } finally {
    client.destroy();
  }
}

export async function r2Stat(storageKey: string): Promise<ObjectStat | null> {
  const config = r2Config();
  if (!config) return null;
  const key = assertStorageKey(storageKey);
  const { HeadObjectCommand } = await loadS3();
  try {
    const head = await send<HeadResult>(config, new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
    return {
      storageKey: key,
      byteSize: Number(head.ContentLength ?? 0),
      mimeType: mimeOf(head.ContentType),
      url: config.publicUrl ? r2PublicObjectUrl(config.publicUrl, key) : null,
    };
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export async function r2Read(storageKey: string): Promise<Buffer | null> {
  const config = r2Config();
  if (!config) return null;
  const key = assertStorageKey(storageKey);
  const { GetObjectCommand } = await loadS3();
  try {
    const object = await send<GetResult>(config, new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const transform = object.Body?.transformToByteArray;
    if (!transform) return null;
    return Buffer.from(await transform.call(object.Body));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export async function r2Write(storageKey: string, data: Buffer, mimeType?: string): Promise<void> {
  const config = requiredConfig();
  const key = assertStorageKey(storageKey);
  const { PutObjectCommand } = await loadS3();
  await send(config, new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    Body: data,
    ContentType: mimeType?.split(";")[0]?.trim() || "application/octet-stream",
  }));
}

export async function r2Remove(storageKey: string): Promise<void> {
  const config = r2Config();
  if (!config) return;
  const key = assertStorageKey(storageKey);
  const { DeleteObjectCommand } = await loadS3();
  try {
    await send(config, new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
}

/**
 * Presigned client PUT. Bytes go to R2, not through this server.
 * The upload grant in `authorization` is intentionally omitted.
 */
export async function r2DirectTarget(input: DirectUploadRequest): Promise<DirectUploadTarget> {
  const config = requiredConfig();
  const storageKey = assertStorageKey(input.storageKey);
  const { S3Client, PutObjectCommand } = await loadS3();
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const client = new S3Client(clientOptions(config));
  try {
    const url = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: storageKey,
        ContentType: input.mimeType,
      }),
      {
        expiresIn: R2_PUT_EXPIRES_SECONDS,
        // Bind Content-Type to the signature and keep it as a request header.
        signableHeaders: new Set(["content-type"]),
        unhoistableHeaders: new Set(["content-type"]),
      },
    );
    return {
      method: "PUT",
      url: assertPresignedUrl(url, config.accountId),
      headers: { "content-type": input.mimeType },
      publicUrl: config.publicUrl ? r2PublicObjectUrl(config.publicUrl, storageKey) : null,
    };
  } finally {
    client.destroy();
  }
}

export async function r2PresignedGet(
  storageKey: string,
  options: { filename: string; mimeType: string; download: boolean },
): Promise<string> {
  const config = requiredConfig();
  const key = assertStorageKey(storageKey);
  const filename = options.filename.replace(/[\r\n"]/g, "") || "file";
  const disposition = `${options.download ? "attachment" : "inline"}; filename="${filename}"`;
  const { S3Client, GetObjectCommand } = await loadS3();
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const client = new S3Client(clientOptions(config));
  try {
    const url = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: config.bucket,
        Key: key,
        ResponseContentDisposition: disposition,
        ResponseContentType: options.mimeType || undefined,
      }),
      { expiresIn: R2_GET_EXPIRES_SECONDS },
    );
    return assertPresignedUrl(url, config.accountId);
  } finally {
    client.destroy();
  }
}
