import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CardDetailView } from "@/components/card-detail";
import { canEditBoard } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getBoard, getCard } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export default async function CardPage({ params }: { params: Promise<{ id: string }> }) {
  await ensureDatabase();
  const { id } = await params;
  const user = await requireUser();
  const board = await getBoard();
  const card = await getCard(id, board);
  if (!card) notFound();
  return (
    <AppShell user={user} active="card">
      <CardDetailView card={card} board={board} canEdit={canEditBoard(user.role)} />
    </AppShell>
  );
}
