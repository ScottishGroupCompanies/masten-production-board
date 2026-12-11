import { remoteStorageConfigured } from "./storage/r2-config";

export const BOT_NAME = "Masten Orders bot";

export function intakeApiKey(): string {
  const configured = process.env.INTAKE_API_KEY?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") return "";
  return "dev-masten-intake-key";
}

export type D1Config = {
  accountId: string;
  databaseId: string;
  apiToken: string;
};

export function databaseUrl(): string {
  return process.env.DATABASE_URL?.trim() || "file:./data/masten.db";
}

export function databaseAuthToken(): string {
  return process.env.DATABASE_AUTH_TOKEN?.trim() || process.env.TURSO_AUTH_TOKEN?.trim() || "";
}

export function d1Config(): D1Config | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID?.trim() ?? "";
  const apiToken = process.env.CLOUDFLARE_D1_API_TOKEN?.trim() ?? "";
  if (accountId && databaseId && apiToken) return { accountId, databaseId, apiToken };
  if (accountId || databaseId || apiToken) {
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, and CLOUDFLARE_D1_API_TOKEN must all be set to use Cloudflare D1.",
    );
  }
  return null;
}

export function isD1Database(): boolean {
  return d1Config() !== null;
}

export function isLibsqlDatabase(url = databaseUrl()): boolean {
  if (isD1Database()) return false;
  return url.startsWith("libsql://") || url.startsWith("https://");
}

export function isRemoteDatabase(url = databaseUrl()): boolean {
  return isD1Database() || isLibsqlDatabase(url);
}

export function assertProductionConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (!isD1Database() && isLibsqlDatabase()) {
    if (!databaseAuthToken()) {
      throw new Error("DATABASE_AUTH_TOKEN is required when DATABASE_URL is a Turso libsql:// or https:// URL.");
    }
  }
  if (!isD1Database() && !isLibsqlDatabase()) {
    throw new Error(
      "Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, and CLOUDFLARE_D1_API_TOKEN for the production D1 database.",
    );
  }
  if (!remoteStorageConfigured()) {
    throw new Error(
      "Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME, or BLOB_READ_WRITE_TOKEN, so attachments are stored remotely.",
    );
  }
  if (!process.env.INTAKE_API_KEY?.trim()) {
    throw new Error("INTAKE_API_KEY is required in production.");
  }
}
