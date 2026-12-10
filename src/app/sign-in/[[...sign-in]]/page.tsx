import { SignIn } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthFrame } from "@/components/auth-frame";
import { ClerkMissing } from "@/components/clerk-missing";
import { clerkConfigured } from "@/lib/clerk-env";

export const metadata = { title: "Sign in · Masten Production Board" };

export default async function SignInPage() {
  await connection();
  return (
    <AuthFrame title="Sign in" lede="Shop accounts for the production board.">
      {clerkConfigured() ? (
        <Suspense fallback={<p className="text-sm text-muted-foreground">Opening sign-in…</p>}>
          <SignedOutSignIn />
        </Suspense>
      ) : (
        <ClerkMissing />
      )}
    </AuthFrame>
  );
}

async function SignedOutSignIn() {
  const { isAuthenticated } = await auth();
  if (isAuthenticated) redirect("/");
  return <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" fallbackRedirectUrl="/" />;
}
