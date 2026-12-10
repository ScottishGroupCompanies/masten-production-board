import { SignUp } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AuthFrame } from "@/components/auth-frame";
import { ClerkMissing } from "@/components/clerk-missing";
import { clerkConfigured } from "@/lib/clerk-env";

export const metadata = { title: "Sign up · Masten Production Board" };

export default async function SignUpPage() {
  await connection();
  return (
    <AuthFrame title="Sign up" lede="Use the email an admin added to the shop list.">
      {clerkConfigured() ? (
        <Suspense fallback={<p className="text-sm text-muted-foreground">Opening sign-up…</p>}>
          <SignedOutSignUp />
        </Suspense>
      ) : (
        <ClerkMissing />
      )}
    </AuthFrame>
  );
}

async function SignedOutSignUp() {
  const { isAuthenticated } = await auth();
  if (isAuthenticated) redirect("/");
  return <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" fallbackRedirectUrl="/" />;
}
