import { authorizeIntake, intakeError } from "@/lib/http";
import { acknowledgeLifesaverSync, parseAckBody } from "@/lib/lifesaver-sync";
import { ensureDatabase } from "@/lib/seed";

export async function POST(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const body = await request.json();
    return Response.json({ results: await acknowledgeLifesaverSync(parseAckBody(body)) });
  } catch (error) {
    return intakeError(error);
  }
}
