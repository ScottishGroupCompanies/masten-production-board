import { requireApiUser } from "@/lib/auth";
import { get } from "@/lib/db";

export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const [revisionRow, meta] = await Promise.all([
    get<{ revision: string | null; n: number | bigint }>("select max(updated_at) as revision, count(*) as n from cards"),
    get<{ value: string }>("select value from meta where key = ?", ["board_revision"]),
  ]);
  return Response.json({
    revision: `${revisionRow?.revision ?? ""}:${Number(revisionRow?.n ?? 0)}:${meta?.value ?? ""}`,
  });
}
