// Next.js 16 proxy. @opennextjs/cloudflare bundles this file as Worker middleware.
// Do not add src/middleware.ts as well: Next.js 16 fails the build when both exist.
import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextMiddleware, type NextRequest } from "next/server";
import { isMachinePath } from "@/lib/access";
import { clerkConfigured, clerkPublishableKey } from "@/lib/clerk-env";

let clerkHandler: NextMiddleware | null = null;

function clerkProxy(): NextMiddleware {
  if (!clerkHandler) {
    // Do not pass secretKey here. Clerk reads CLERK_SECRET_KEY from the environment.
    // Passing it requires CLERK_ENCRYPTION_KEY and 500s when that key is absent.
    clerkHandler = clerkMiddleware({
      publishableKey: clerkPublishableKey(),
      signInUrl: "/sign-in",
      signUpUrl: "/sign-up",
    });
  }
  return clerkHandler;
}

export function proxy(request: NextRequest, event: NextFetchEvent) {
  if (isMachinePath(request.nextUrl.pathname)) return NextResponse.next();
  if (!clerkConfigured()) return NextResponse.next();
  return clerkProxy()(request, event);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|api/intake|api/webhooks|api/cron|.*\\.(?:png|webp|svg|ico|jpe?g|gif)$).*)",
  ],
};
