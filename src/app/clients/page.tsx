import { AppShell } from "@/components/app-shell";
import { ClientsView } from "@/components/clients-view";
import { requireUser } from "@/lib/auth";
import { getClients } from "@/lib/queries";
import { ensureDatabase } from "@/lib/seed";

export default async function ClientsPage() {
  await ensureDatabase();
  const user = await requireUser();
  const data = await getClients();
  return (
    <AppShell user={user} active="clients">
      <ClientsView clients={data.clients} revision={data.revision} />
    </AppShell>
  );
}
