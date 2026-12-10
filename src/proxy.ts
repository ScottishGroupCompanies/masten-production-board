import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextMiddleware, type NextRequest } from "next/server";
import { isMachinePath } from "@/lib/access";
import { clerkConfigured, clerkPublishableKey, clerkSecretKey } from "@/lib/clerk-env";

let clerkHandler: NextMiddleware | null = null;

function clerkProxy(): NextMiddleware {
  if (!clerkHandler) {
    clerkHandler = clerkMiddleware({
      publishableKey: clerkPublishableKey(),
      secretKey: clerkSecretKey(),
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
