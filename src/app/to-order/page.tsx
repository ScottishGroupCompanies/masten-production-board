import { AppShell } from "@/components/app-shell";
import { ToOrderView } from "@/components/to-order-view";
import { canEditBoard } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getBoard, getInStock, getOrderedHistory, getToOrder } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export default async function ToOrderPage({ searchParams }: { searchParams: Promise<{ tab?: string; card?: string }> }) {
  await ensureDatabase();
  const user = await requireUser();
  const [data, inStock, history, board, params] = await Promise.all([getToOrder(), getInStock(), getOrderedHistory(), getBoard(), searchParams]);
  const tab = params.tab === "history" || params.tab === "stock" ? params.tab : "order";
  return (
    <AppShell user={user} active="order">
      <ToOrderView
        lines={data.lines}
        history={history}
        inStock={inStock.lines}
        revision={inStock.revision}
        canEdit={canEditBoard(user.role)}
        tab={tab}
        board={board}
        initialCardId={typeof params.card === "string" ? params.card : null}
      />
    </AppShell>
  );
}
