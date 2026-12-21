import { authorizeIntake, intakeError } from "@/lib/http";
import { listInventory, publicInventoryItem } from "@/lib/inventory";
import { ensureDatabase } from "@/lib/seed";

export async function GET(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const url = new URL(request.url);
    const items = await listInventory({
      kind: url.searchParams.get("kind") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      code: url.searchParams.get("code") ?? undefined,
      reservedFor: url.searchParams.get("reservedFor") ?? undefined,
    });
    return Response.json({ items: items.map(publicInventoryItem), count: items.length });
  } catch (error) {
    return intakeError(error);
  }
}
