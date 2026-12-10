import { randomUUID } from "crypto";
import type { Tx } from "./d1";
import { parseLoginEmail } from "./login-email";
import { get, transaction } from "./db";

export class AccountError extends Error {}

export type AccountRole = "admin" | "marketing";

/** Stored on new rows so the old column stays, and so it cannot be used as a password. */
export const RETIRED_PASSWORD_HASH = "retired-clerk";

export type AllowlistInput = {
  name: string;
  email: string;
  role: string;
};

export type PreparedUser = {
  name: string;
  email: string;
  role: AccountRole;
  passwordHash: string;
};

const EMAIL_HINT = "Enter the email address they will use to sign in.";

export function parseRole(value: string): AccountRole | null {
  const role = value.trim().toLowerCase();
  if (role === "admin" || role === "full" || role === "full access") return "admin";
  if (role === "marketing") return "marketing";
  return null;
}

export function parsePersonName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 80) return null;
  return name;
}

export function prepareAllowlistUser(input: AllowlistInput): PreparedUser {
  const name = parsePersonName(input.name);
  if (!name) throw new AccountError("Enter a name.");
  const email = parseLoginEmail(input.email);
  if (!email) throw new AccountError(EMAIL_HINT);
  const role = parseRole(input.role);
  if (!role) throw new AccountError("Choose full access or marketing.");
  return { name, email, role, passwordHash: RETIRED_PASSWORD_HASH };
}

export async function insertUserRecord(
  tx: Tx,
  user: PreparedUser & { id: string; createdAt: string },
): Promise<void> {
  const email = parseLoginEmail(user.email);
  if (!email) throw new AccountError(EMAIL_HINT);
  const existing = await tx.all<{ id: string }>("select id from users where email = ?", [email]);
  if (existing[0]) throw new AccountError("That email is already on the list.");
  try {
    await tx.run(
      `insert into users (id, email, name, password_hash, role, created_at) values (?, ?, ?, ?, ?, ?)`,
      [user.id, email, user.name, user.passwordHash || RETIRED_PASSWORD_HASH, user.role, user.createdAt],
    );
  } catch (error) {
    if (isUniqueConstraint(error)) throw new AccountError("That email is already on the list.");
    throw error;
  }
}

export async function addAllowlistUser(input: AllowlistInput): Promise<void> {
  const prepared = prepareAllowlistUser(input);
  try {
    await transaction((tx) =>
      insertUserRecord(tx, {
        ...prepared,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    if (error instanceof AccountError) throw error;
    if (isUniqueConstraint(error)) throw new AccountError("That email is already on the list.");
    throw error;
  }
}

export async function renameUserRecord(tx: Tx, userId: string, name: string): Promise<void> {
  const parsed = parsePersonName(name);
  if (!parsed) throw new AccountError("Enter a name.");
  const existing = await tx.all<{ id: string }>("select id from users where id = ?", [userId]);
  if (!existing[0]) throw new AccountError("That person is not on the list.");
  await tx.run("update users set name = ? where id = ?", [parsed, userId]);
}

export async function renameAllowlistUser(userId: string, name: string): Promise<void> {
  await transaction((tx) => renameUserRecord(tx, userId, name));
}

export async function changeUserRole(tx: Tx, userId: string, role: AccountRole): Promise<void> {
  const existing = await tx.all<{ id: string; role: string }>("select id, role from users where id = ?", [userId]);
  if (!existing[0]) throw new AccountError("That person is not on the list.");
  if (existing[0].role === role) return;
  await tx.run(
    `update users set role = ?
     where id = ?
       and (
         role != 'admin'
         or ? = 'admin'
         or (select count(*) from users where role = 'admin') > 1
       )`,
    [role, userId, role],
  );
  const after = await tx.all<{ role: string }>("select role from users where id = ?", [userId]);
  if (after[0]?.role !== role) throw new AccountError("The last full-access person cannot be changed to marketing.");
}

export async function setManagedRole(userId: string, role: AccountRole): Promise<void> {
  await transaction((tx) => changeUserRole(tx, userId, role));
}

export async function removeUserRecord(tx: Tx, userId: string): Promise<void> {
  const existing = await tx.all<{ id: string }>("select id from users where id = ?", [userId]);
  if (!existing[0]) throw new AccountError("That person is not on the list.");
  await tx.run(
    `delete from card_assignees
     where user_id = ?
       and (
         (select role from users where id = ?) != 'admin'
         or (select count(*) from users where role = 'admin') > 1
       )`,
    [userId, userId],
  );
  await tx.run(
    `delete from users
     where id = ?
       and (
         role != 'admin'
         or (select count(*) from users where role = 'admin') > 1
       )`,
    [userId],
  );
  const after = await tx.all<{ id: string }>("select id from users where id = ?", [userId]);
  if (after[0]) throw new AccountError("The last full-access person cannot be removed.");
}

export async function removeManagedUser(userId: string): Promise<void> {
  await transaction((tx) => removeUserRecord(tx, userId));
}

export async function countFullAccess(): Promise<number> {
  const row = await get<{ n: number | bigint }>("select count(*) as n from users where role = 'admin'");
  return Number(row?.n ?? 0);
}

function isUniqueConstraint(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unique/i.test(message);
}
