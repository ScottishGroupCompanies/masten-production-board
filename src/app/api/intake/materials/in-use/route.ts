import { authorizeIntake, intakeError } from "@/lib/http";
import { readMatsInUse } from "@/lib/intake";
import { ensureDatabase } from "@/lib/seed";

export async function GET(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    return Response.json(await readMatsInUse(request.url));
  } catch (error) {
    return intakeError(error);
  }
}
