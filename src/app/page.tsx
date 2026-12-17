import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { BoardClient } from "@/components/board-client";
import { canEditBoard } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getBoard } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export default async function BoardPage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  await ensureDatabase();
  const user = await requireUser();
  const [data, params] = await Promise.all([getBoard(), searchParams]);
  return (
    <AppShell user={user} active="board">
      <Suspense fallback={null}>
        <BoardClient data={data} userId={user.id} canEdit={canEditBoard(user.role)} initialCardId={params.card ?? null} />
      </Suspense>
    </AppShell>
  );
}
