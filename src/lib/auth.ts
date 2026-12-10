import { auth, currentUser } from "@clerk/nextjs/server";
import { forbidden, redirect } from "next/navigation";
import { canEditBoard, canOpenUsers } from "./access";
import { displayNameFromEmail, roleForVerifiedEmails, serverAllowlist, type BoardRole } from "./allowlist";
import { preferredVerifiedEmails, type ClerkEmail } from "./clerk-email";
import { clerkConfigured } from "./clerk-env";
import { RETIRED_PASSWORD_HASH } from "./users";
import { randomUUID } from "crypto";
import { all, get, run, transaction } from "./db";
import { ensureDatabase } from "./seed";

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  role: string;
};

type BoardResult = { ok: true; user: CurrentUser } | { ok: false; status: 401 | 403 | 503; error: string };

export async function currentBoardUser(): Promise<CurrentUser | null> {
  const result = await resolveBoardUser();
  return result.ok ? result.user : null;
}

export async function requireUser(): Promise<CurrentUser> {
  const result = await resolveBoardUser();
  if (!result.ok) {
    if (result.status === 403) redirect("/waiting");
    redirect("/sign-in");
  }
  return result.user;
}

/** Full access. Marketing accounts are rejected with 403. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!canOpenUsers(user.role)) forbidden();
  return user;
}

/** Any board change. Marketing accounts are rejected with 403. */
export async function requireWriter(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!canEditBoard(user.role)) forbidden();
  return user;
}

/** Route handlers. Pages use requireUser, which redirects instead of returning JSON. */
export async function requireApiUser(): Promise<CurrentUser | Response> {
  const result = await resolveBoardUser();
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return result.user;
}

export async function listStaff(): Promise<CurrentUser[]> {
  return all<CurrentUser>("select id, email, name, role from users order by name");
}

/** Signed-in Clerk identity for the waiting page. Null when signed out or Clerk is not configured. */
export async function clerkSignedInEmail(): Promise<{ email: string; verified: boolean } | null> {
  if (!clerkConfigured()) return null;
  const { isAuthenticated } = await auth();
  if (!isAuthenticated) return null;
  const clerkUser = await currentUser();
  if (!clerkUser) return null;
  const emails = emailsFromClerk(clerkUser);
  const verified = preferredVerifiedEmails(emails);
  if (verified[0]) return { email: verified[0], verified: true };
  const primary = emails.find((item) => item.primary)?.email.trim().toLowerCase() ?? "";
  return { email: primary, verified: false };
}

async function resolveBoardUser(): Promise<BoardResult> {
  if (!clerkConfigured()) {
    return { ok: false, status: 503, error: "Sign-in is not configured." };
  }
  const { isAuthenticated, userId } = await auth();
  if (!isAuthenticated || !userId) return { ok: false, status: 401, error: "Unauthorized" };
  await ensureDatabase();
  const clerkUser = await currentUser();
  const emails = preferredVerifiedEmails(emailsFromClerk(clerkUser));
  if (!emails.length) return { ok: false, status: 403, error: "Not authorized" };
  const user = await matchAllowlist(emails, clerkDisplayName(clerkUser));
  if (!user) return { ok: false, status: 403, error: "Not authorized" };
  await rememberClerkUser(user.id, userId);
  return { ok: true, user };
}

async function matchAllowlist(emails: string[], fallbackName: string): Promise<CurrentUser | null> {
  const { full, view } = serverAllowlist();
  const fromEnv = roleForVerifiedEmails(emails, full, view);
  const placeholders = emails.map(() => "?").join(", ");
  const rows = await all<CurrentUser>(
    `select id, email, name, role from users where email in (${placeholders})`,
    emails,
  );
  if (fromEnv) {
    const existing = rows.find((row) => row.email === fromEnv.email);
    return ensureAllowlistUser(fromEnv.email, fromEnv.role, existing, fallbackName);
  }
  const fromDb = emails
    .map((email) => rows.find((row) => row.email === email))
    .find((row) => row && (row.role === "admin" || row.role === "marketing"));
  return fromDb ?? null;
}

async function ensureAllowlistUser(
  email: string,
  role: BoardRole,
  existing: CurrentUser | undefined,
  fallbackName: string,
): Promise<CurrentUser> {
  if (!existing) {
    const id = randomUUID();
    const name = fallbackName || displayNameFromEmail(email);
    await run(
      `insert into users (id, email, name, password_hash, role, created_at) values (?, ?, ?, ?, ?, ?)`,
      [id, email, name, RETIRED_PASSWORD_HASH, role, new Date().toISOString()],
    );
    return { id, email, name, role };
  }
  if (existing.role !== role) {
    await run("update users set role = ? where id = ?", [role, existing.id]);
  }
  return { ...existing, role };
}

function clerkDisplayName(user: Awaited<ReturnType<typeof currentUser>>): string {
  if (!user) return "";
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name.slice(0, 80);
}

function emailsFromClerk(user: Awaited<ReturnType<typeof currentUser>>): ClerkEmail[] {
  if (!user) return [];
  return user.emailAddresses.map((item) => ({
    email: item.emailAddress,
    verified: item.verification?.status === "verified",
    primary: item.id === user.primaryEmailAddressId,
  }));
}

async function rememberClerkUser(boardUserId: string, clerkUserId: string): Promise<void> {
  const current = await get<{ clerk_user_id: string | null }>("select clerk_user_id from users where id = ?", [boardUserId]);
  if (current?.clerk_user_id === clerkUserId) return;
  try {
    await transaction(async (tx) => {
      await tx.run("update users set clerk_user_id = null where clerk_user_id = ? and id != ?", [clerkUserId, boardUserId]);
      await tx.run("update users set clerk_user_id = ? where id = ?", [clerkUserId, boardUserId]);
    });
  } catch (error) {
    console.error("Could not store the Clerk user id on the allowlist row.");
    console.error(error instanceof Error ? error.name : "unknown");
  }
}
