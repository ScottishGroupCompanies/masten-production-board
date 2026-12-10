import { CLERK_MISSING_MESSAGE } from "@/lib/clerk-env";

export function ClerkMissing() {
  return (
    <p role="alert" className="rounded-lg border border-destructive/30 bg-white px-3 py-3 text-sm leading-relaxed text-destructive">
      {CLERK_MISSING_MESSAGE}
    </p>
  );
}
