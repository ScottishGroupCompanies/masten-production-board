import { authorizeIntake, intakeError } from "@/lib/http";
import {
  AUTOMATION_ACTOR,
  addInventoryReservationNote,
  publicInventoryItem,
  removeInventoryReservationNote,
} from "@/lib/inventory";
import { ensureDatabase } from "@/lib/seed";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      workOrder?: string;
      invoice?: string;
      customer?: string;
      note?: string;
    };
    const item = await addInventoryReservationNote(
      decodeURIComponent(id),
      {
        workOrder: body.workOrder,
        invoice: body.invoice,
        customer: body.customer,
        note: body.note,
      },
      AUTOMATION_ACTOR,
    );
    return Response.json({ item: publicInventoryItem(item) });
  } catch (error) {
    return intakeError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const { id } = await context.params;
    const workOrder = new URL(request.url).searchParams.get("workOrder") ?? "";
    const item = await removeInventoryReservationNote(decodeURIComponent(id), workOrder, AUTOMATION_ACTOR);
    return Response.json({ item: publicInventoryItem(item) });
  } catch (error) {
    return intakeError(error);
  }
}
