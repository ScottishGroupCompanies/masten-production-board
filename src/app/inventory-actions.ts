"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireWriter } from "@/lib/auth";
import { CardError } from "@/lib/board-types";
import {
  createInventoryItem,
  deleteInventoryItem,
  markInventoryUsed,
  restoreInventoryItem,
  updateInventoryItem,
  type InventoryWrite,
} from "@/lib/inventory";
import { ensureDatabase } from "@/lib/seed";

export type InventoryActionResult = { ok: true } | { ok: false; error: string };

function refresh() {
  revalidatePath("/inventory");
  revalidatePath("/to-order");
}

async function run(fn: () => Promise<void>): Promise<InventoryActionResult> {
  try {
    await ensureDatabase();
    await fn();
    refresh();
    return { ok: true };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof CardError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "That inventory change could not be saved." };
  }
}

export async function addInventoryPiece(input: InventoryWrite): Promise<InventoryActionResult> {
  const user = await requireWriter();
  return run(() => createInventoryItem(input, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function editInventoryPiece(id: string, input: Partial<InventoryWrite>): Promise<InventoryActionResult> {
  const user = await requireWriter();
  return run(() => updateInventoryItem(id, input, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function markInventoryPieceUsed(
  id: string,
  input: { workOrder?: string; invoice?: string; note?: string },
): Promise<InventoryActionResult> {
  const user = await requireWriter();
  return run(() => markInventoryUsed(id, input, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function restoreInventoryPiece(id: string): Promise<InventoryActionResult> {
  const user = await requireWriter();
  return run(() => restoreInventoryItem(id, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function removeInventoryPiece(id: string): Promise<InventoryActionResult> {
  await requireWriter();
  return run(() => deleteInventoryItem(id));
}
