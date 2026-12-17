import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { boardCardHref } from "@/lib/card-navigation";
import { get } from "@/lib/db";
import { ensureDatabase } from "@/lib/seed";

/**
 * Older links open /cards/:id. The card itself is the board with ?card= set,
 * so Back returns to the board instead of another card or the previous site.
 */
export default async function CardPage({ params }: { params: Promise<{ id: string }> }) {
  await ensureDatabase();
  const { id } = await params;
  await requireUser();
  const row = await get<{ id: string }>("select id from cards where id = ?", [id]);
  if (!row) notFound();
  redirect(boardCardHref(id));
}
