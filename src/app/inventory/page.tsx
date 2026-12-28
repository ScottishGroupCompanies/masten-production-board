import { AppShell } from "@/components/app-shell";
import { InventoryView } from "@/components/inventory-view";
import { canEditBoard } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { listInventory, lookupReservedOrders } from "@/lib/inventory";
import { annotateInventoryItems } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export const metadata = { title: "Inventory · Masten Production Board" };

export default async function InventoryPage() {
  await ensureDatabase();
  const user = await requireUser();
  const items = await annotateInventoryItems(await listInventory());
  const orders = await lookupReservedOrders(items);
  return (
    <AppShell user={user} active="inventory">
      <InventoryView items={items} orders={orders} canEdit={canEditBoard(user.role)} />
    </AppShell>
  );
}
