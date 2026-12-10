import { authorizeIntake, intakeError } from "@/lib/http";
import { listLifesaverSyncHistory } from "@/lib/lifesaver-sync";
import { ensureDatabase } from "@/lib/seed";

export async function GET(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const workOrder = new URL(request.url).searchParams.get("wo") ?? "";
    return Response.json(await listLifesaverSyncHistory(workOrder));
  } catch (error) {
    return intakeError(error);
  }
}
