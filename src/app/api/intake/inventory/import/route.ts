import { authorizeIntake, intakeError } from "@/lib/http";
import { AUTOMATION_ACTOR, importInventory } from "@/lib/inventory";
import { ensureDatabase } from "@/lib/seed";

export async function POST(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const body = await request.json();
    return Response.json(await importInventory(body, AUTOMATION_ACTOR));
  } catch (error) {
    return intakeError(error);
  }
}
