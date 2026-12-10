/** Shown on the sign-in page when Clerk is not configured. The build does not require these. */
export const CLERK_MISSING_MESSAGE =
  "Sign-in is not configured. Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY, then reload.";

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function clerkPublishableKey(): string {
  return readEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
}

export function clerkSecretKey(): string {
  return readEnv("CLERK_SECRET_KEY");
}

export function clerkConfigured(): boolean {
  return clerkPublishableKey().length > 0 && clerkSecretKey().length > 0;
}
