import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AccountButton } from "@/components/account-button";
import { AuthFrame } from "@/components/auth-frame";
import { clerkSignedInEmail, currentBoardUser } from "@/lib/auth";
import { clerkConfigured } from "@/lib/clerk-env";

export const metadata = { title: "Not authorized · Masten Production Board" };

export default async function WaitingPage() {
  await connection();
  if (!clerkConfigured()) redirect("/sign-in");
  if (await currentBoardUser()) redirect("/");
  const identity = await clerkSignedInEmail();
  if (!identity) redirect("/sign-in");
  return (
    <AuthFrame title="Not authorized" lede="You're signed in, and this account is not on the shop list.">
      <div className="space-y-4 rounded-xl border bg-card p-4">
        {identity.verified ? (
          <p className="text-base leading-relaxed">
            Ask Jenny to add <span className="font-medium">{identity.email}</span>. A verified email has to be on the server allowlist, or added by someone with full access.
          </p>
        ) : (
          <p className="text-base leading-relaxed">
            {identity.email ? `Verify ${identity.email}, then ask Jenny to add it.` : "Verify your email, then ask Jenny to add it."} Only a verified email can be matched.
          </p>
        )}
        <p className="text-sm leading-relaxed text-muted-foreground">
          Full access can change the board. Marketing can look at every card and download photos, and cannot change anything.
        </p>
        <Suspense fallback={<span className="inline-block size-8 rounded-full bg-zinc-200" aria-hidden />}>
          <AccountButton />
        </Suspense>
      </div>
    </AuthFrame>
  );
}
