import { authorizeIntake, intakeError } from "@/lib/http";
import { listPendingLifesaverSync } from "@/lib/lifesaver-sync";
import { ensureDatabase } from "@/lib/seed";

export async function GET(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    return Response.json({ events: await listPendingLifesaverSync() });
  } catch (error) {
    return intakeError(error);
  }
}
