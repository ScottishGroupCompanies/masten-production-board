/** Clerk Backend API 429. Session checks that stay on the signed token are not this error. */
export function clerkRetryDelayMs(error: unknown): number | null {
  if (!isClerkRateLimit(error)) return null;
  const retryAfter = error && typeof error === "object" ? (error as { retryAfter?: unknown }).retryAfter : undefined;
  const seconds = typeof retryAfter === "number" && retryAfter > 0 ? retryAfter : 1;
  return Math.min(seconds, 4) * 1000;
}

function isClerkRateLimit(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { status?: unknown; errors?: { code?: string }[]; message?: string };
  if (record.status === 429) return true;
  if (record.errors?.some((item) => item.code === "too_many_requests")) return true;
  return typeof record.message === "string" && /too many requests/i.test(record.message);
}
