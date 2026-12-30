"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireUser, requireWriter } from "@/lib/auth";
import { getCard } from "@/lib/queries";
import { CardError, type CardInput } from "@/lib/board-types";
import { ensureDatabase } from "@/lib/seed";
import * as writes from "@/lib/writes";

export type ActionResult = { ok: true } | { ok: false; error: string };

function isRedirect(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    String((error as { digest?: string }).digest).startsWith("NEXT_REDIRECT")
  );
}

function refresh(cardId?: string) {
  revalidatePath("/");
  revalidatePath("/to-order");
  if (cardId) revalidatePath(`/cards/${cardId}`);
}

async function run(cardId: string | undefined, fn: () => Promise<void>): Promise<ActionResult> {
  try {
    await ensureDatabase();
    await fn();
    refresh(cardId);
    return { ok: true };
  } catch (error) {
    unstable_rethrow(error);
    if (isRedirect(error)) throw error;
    if (error instanceof CardError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "That change could not be saved." };
  }
}

export async function createCard(input: CardInput): Promise<ActionResult & { id?: string }> {
  const user = await requireWriter();
  try {
    await ensureDatabase();
    const created = await writes.createWorkCard(input, { name: user.name, userId: user.id });
    refresh(created.id);
    return { ok: true, id: created.id };
  } catch (error) {
    unstable_rethrow(error);
    if (isRedirect(error)) throw error;
    if (error instanceof CardError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "The card could not be created." };
  }
}

export async function saveCard(id: string, input: CardInput) {
  const user = await requireWriter();
  return run(id, () => writes.updateWorkCard(id, input, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function saveSbMat(id: string, sbMat: boolean) {
  const user = await requireWriter();
  return run(id, () => writes.setCardSbMat(id, sbMat, { name: user.name, userId: user.id }));
}

/** Start and due dates. Other client fields stay on Save. */
export async function saveCardDates(id: string, input: { dueDate?: string | null; startDate?: string | null }) {
  const user = await requireWriter();
  return run(id, () => writes.updateCardDates(id, input, { name: user.name, userId: user.id }));
}

export async function saveOrder(groups: { listId: string; cardIds: string[] }[]) {
  const user = await requireWriter();
  return run(undefined, () => writes.saveOrder(groups, { name: user.name, userId: user.id }));
}

export async function archiveCard(id: string, archived: boolean) {
  const user = await requireWriter();
  return run(id, () => writes.setArchived(id, archived, { name: user.name, userId: user.id }));
}

export async function changeMaterialStatus(materialId: string, status: string, cardId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.setMaterialStatus(materialId, status, { name: user.name, userId: user.id }));
}

export async function toggleOrdered(materialId: string, cardId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.toggleMaterialOrdered(materialId, { name: user.name, userId: user.id }));
}

export async function addManualOrder(input: {
  kind: string;
  itemCode: string;
  vendor?: string;
  sizeText?: string;
  quantity?: string;
  workOrderNumber?: string;
  customerName?: string;
  note?: string;
}) {
  const user = await requireWriter();
  const { createManualOrderLine } = await import("@/lib/manual-orders");
  return run(undefined, () => createManualOrderLine(input, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function lookupManualOrderCustomer(workOrderNumber: string): Promise<{ ok: true; customerName: string | null } | { ok: false; error: string }> {
  await requireWriter();
  try {
    await ensureDatabase();
    const { lookupWorkOrderCustomer } = await import("@/lib/manual-orders");
    return { ok: true, customerName: await lookupWorkOrderCustomer(workOrderNumber) };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof CardError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "That work order could not be looked up." };
  }
}

export async function toggleManualOrdered(id: string) {
  const user = await requireWriter();
  const { toggleManualOrderLine } = await import("@/lib/manual-orders");
  return run(undefined, () => toggleManualOrderLine(id, { name: user.name, userId: user.id }));
}

export async function removeManualOrder(id: string) {
  const user = await requireWriter();
  const { removeManualOrderLine } = await import("@/lib/manual-orders");
  return run(undefined, () => removeManualOrderLine(id, { name: user.name, userId: user.id }));
}

export async function setReceivingStatus(
  items: { materialId: string; cardId: string; manual: boolean }[],
  status: string,
) {
  const user = await requireWriter();
  const actor = { name: user.name, userId: user.id };
  return run(undefined, async () => {
    const { setManualOrderStatus } = await import("@/lib/manual-orders");
    const { all } = await import("@/lib/db");
    for (const item of items) {
      if (!item.manual) {
        await writes.setMaterialStatus(item.materialId, status, actor);
        continue;
      }
      const manual = await all<{ work_order_number: string; item_code: string; kind: string }>(
        "select work_order_number, item_code, kind from manual_order_lines where id = ?",
        [item.materialId],
      );
      const row = manual[0];
      const matches = row?.work_order_number
        ? await all<{ id: string }>(
            `select material_lines.id
             from material_lines join cards on cards.id = material_lines.card_id
             where cards.work_order_number = ? and material_lines.kind = ? and material_lines.item_code = ?`,
            [row.work_order_number, row.kind, row.item_code],
          )
        : [];
      if (matches.length) {
        for (const match of matches) await writes.setMaterialStatus(match.id, status, actor);
      }
      await setManualOrderStatus(item.materialId, status, actor);
    }
  });
}

export async function toggleInStockPull(materialId: string, cardId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.toggleInStockPull(materialId, { name: user.name, userId: user.id }));
}

export async function createMaterial(cardId: string, input: { kind: string; itemCode: string; vendor?: string; stockStatus?: string }) {
  const user = await requireWriter();
  return run(cardId, () => writes.addMaterial(cardId, input, { name: user.name, userId: user.id }));
}

export async function editMaterial(cardId: string, materialId: string, input: { itemCode: string; vendor: string; kind: string }) {
  const user = await requireWriter();
  return run(cardId, () => writes.updateMaterial(materialId, input, { name: user.name, userId: user.id }));
}

export async function setMetalFrame(cardId: string, materialId: string, metal: boolean) {
  const user = await requireWriter();
  return run(cardId, () => writes.setMetalOverride(materialId, metal, { name: user.name, userId: user.id }));
}

export async function removeMaterial(cardId: string, materialId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.deleteMaterial(materialId, { name: user.name, userId: user.id }));
}

export async function changeField(cardId: string, fieldId: string, value: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.setField(cardId, fieldId, value, { name: user.name, userId: user.id }));
}

export async function changeLabel(cardId: string, labelId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.toggleLabel(cardId, labelId, { name: user.name, userId: user.id }));
}

export async function changeAssignee(cardId: string, userId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.toggleAssignee(cardId, userId, { name: user.name, userId: user.id }));
}

export async function changeCheck(cardId: string, itemId: string, checked: boolean) {
  const user = await requireWriter();
  return run(cardId, () => writes.toggleCheck(itemId, checked, { name: user.name, userId: user.id }));
}

export async function createCheckItem(cardId: string, text: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.addCheckItem(cardId, text, { name: user.name, userId: user.id }));
}

export async function loadCard(id: string) {
  await ensureDatabase();
  await requireUser();
  return getCard(id);
}

export async function saveWorkingNotes(cardId: string, body: string) {
  await requireWriter();
  return run(cardId, () => writes.saveWorkingNotes(cardId, body));
}

export async function createNote(cardId: string, body: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.addNote(cardId, body, { name: user.name, userId: user.id }));
}

/** Small form upload, still capped at 20 MB. The card page uses POST /api/uploads so a large photo is not posted through this action. */
export async function uploadCardFile(cardId: string, formData: FormData) {
  const user = await requireWriter();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false as const, error: "Choose a file first." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const pdfOnly = String(formData.get("kind") ?? "") === "pdf";
  return run(cardId, () =>
    writes.attachFile(
      cardId,
      { filename: file.name, mimeType: file.type || "application/octet-stream", bytes },
      { name: user.name, userId: user.id },
      { pdfOnly },
    ),
  );
}

export async function renameCardFile(cardId: string, attachmentId: string, filename: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.renameAttachment(attachmentId, filename, { name: user.name, userId: user.id }));
}

export async function makeCover(cardId: string, attachmentId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.setCover(attachmentId, { name: user.name, userId: user.id }));
}

export async function removeCardFile(cardId: string, attachmentId: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.deleteAttachment(attachmentId, { name: user.name, userId: user.id }));
}

export async function moveCardTo(cardId: string, listName: string) {
  const user = await requireWriter();
  return run(cardId, () => writes.moveCard(cardId, listName, { name: user.name, userId: user.id }).then(() => undefined));
}

export async function saveCompletedGoal(goal: number) {
  await requireWriter();
  const { setCompletedGoal } = await import("@/lib/completed-counter");
  return run(undefined, () => setCompletedGoal(goal));
}

export async function saveQualityExcluded(cardId: string, excluded: boolean) {
  const user = await requireWriter();
  const { setQualityExcluded } = await import("@/lib/completed-counter");
  return run(cardId, () => setQualityExcluded(cardId, excluded, { name: user.name, userId: user.id }));
}

export async function saveDanceGifBoardDefault(enabled: boolean) {
  await requireWriter();
  const { setDanceGifEnabled } = await import("@/lib/completed-counter");
  return run(undefined, () => setDanceGifEnabled(enabled));
}
