import { AppShell } from "@/components/app-shell";
import { ToOrderView } from "@/components/to-order-view";
import { canEditBoard } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getInStock, getToOrder } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export default async function ToOrderPage() {
  await ensureDatabase();
  const user = await requireUser();
  const [data, inStock] = await Promise.all([getToOrder(), getInStock()]);
  return (
    <AppShell user={user} active="order">
      <ToOrderView
        lines={data.lines}
        inStock={inStock.lines}
        revision={inStock.revision}
        canEdit={canEditBoard(user.role)}
      />
    </AppShell>
  );
}
