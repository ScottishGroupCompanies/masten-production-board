import { authorizeIntake, intakeError } from "@/lib/http";
import { AUTOMATION_ACTOR, markInventoryUsed, publicInventoryItem } from "@/lib/inventory";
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
      note?: string;
    };
    const item = await markInventoryUsed(
      decodeURIComponent(id),
      {
        workOrder: body.workOrder,
        invoice: body.invoice,
        note: body.note,
      },
      AUTOMATION_ACTOR,
    );
    return Response.json({ item: publicInventoryItem(item) });
  } catch (error) {
    return intakeError(error);
  }
}
