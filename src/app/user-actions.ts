"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { ensureDatabase } from "@/lib/seed";
import { serverRoleForEmail } from "@/lib/allowlist";
import { get } from "@/lib/db";
import {
  AccountError,
  addAllowlistUser,
  parseRole,
  removeManagedUser,
  renameAllowlistUser,
  setManagedRole,
} from "@/lib/users";

export type UserActionResult = { ok: true; message: string } | { ok: false; error: string };

function failure(error: unknown): UserActionResult {
  unstable_rethrow(error);
  if (error instanceof AccountError) return { ok: false, error: error.message };
  console.error(error);
  return { ok: false, error: "That change could not be saved." };
}

function refreshBoard() {
  revalidatePath("/users");
  revalidatePath("/");
  revalidatePath("/to-order");
}

export async function addUser(_prev: UserActionResult | null, formData: FormData): Promise<UserActionResult> {
  try {
    await ensureDatabase();
    await requireAdmin();
    await addAllowlistUser({
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      role: String(formData.get("role") ?? "admin"),
    });
    refreshBoard();
    return { ok: true, message: "Added to the list." };
  } catch (error) {
    return failure(error);
  }
}

export async function renameUser(_prev: UserActionResult | null, formData: FormData): Promise<UserActionResult> {
  try {
    await ensureDatabase();
    await requireAdmin();
    await renameAllowlistUser(String(formData.get("userId") ?? ""), String(formData.get("name") ?? ""));
    refreshBoard();
    return { ok: true, message: "Name saved." };
  } catch (error) {
    return failure(error);
  }
}

export async function setUserRole(_prev: UserActionResult | null, formData: FormData): Promise<UserActionResult> {
  try {
    await ensureDatabase();
    await requireAdmin();
    const userId = String(formData.get("userId") ?? "");
    const role = parseRole(String(formData.get("role") ?? ""));
    if (!role) return { ok: false, error: "Choose full access or marketing." };
    const row = await get<{ email: string }>("select email from users where id = ?", [userId]);
    if (row && serverRoleForEmail(row.email)) {
      return { ok: false, error: "That role is set by the server allowlist." };
    }
    await setManagedRole(userId, role);
    refreshBoard();
    return { ok: true, message: "Role saved." };
  } catch (error) {
    return failure(error);
  }
}

export async function removeUser(_prev: UserActionResult | null, formData: FormData): Promise<UserActionResult> {
  try {
    await ensureDatabase();
    await requireAdmin();
    const userId = String(formData.get("userId") ?? "");
    const row = await get<{ email: string }>("select email from users where id = ?", [userId]);
    if (row && serverRoleForEmail(row.email)) {
      return { ok: false, error: "That email is on the server allowlist and can't be removed here." };
    }
    await removeManagedUser(userId);
    refreshBoard();
    return { ok: true, message: "Removed from the list." };
  } catch (error) {
    return failure(error);
  }
}
