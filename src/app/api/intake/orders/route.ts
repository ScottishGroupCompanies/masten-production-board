import { authorizeIntake, intakeError } from "@/lib/http";
import { readOrderList, upsertOrder } from "@/lib/intake";
import { ensureDatabase } from "@/lib/seed";

export async function GET(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    return Response.json(await readOrderList(request.url));
  } catch (error) {
    return intakeError(error);
  }
}

async function upsert(request: Request) {
  const denied = authorizeIntake(request);
  if (denied) return denied;
  try {
    await ensureDatabase();
    const body = await request.json();
    const result = await upsertOrder(body);
    return Response.json(result);
  } catch (error) {
    return intakeError(error);
  }
}

export const PUT = upsert;
export const POST = upsert;
