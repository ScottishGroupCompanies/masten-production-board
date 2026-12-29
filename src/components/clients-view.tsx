"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { boardCardHref } from "@/lib/card-navigation";
import { clientMatches, type ClientEntry } from "@/lib/client-directory";
import { formatRecordDate } from "@/lib/format";
import { formatDimensionDisplay } from "@/lib/dimension-display";
import { Input } from "@/components/ui/input";

export function ClientsView({ clients, revision }: { clients: ClientEntry[]; revision: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const seen = useRef(revision);
  const visible = useMemo(() => clients.filter((client) => clientMatches(client, query)), [clients, query]);
  const orders = visible.reduce((sum, client) => sum + client.orders.length, 0);

  useEffect(() => {
    seen.current = revision;
  }, [revision]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void fetch("/api/board/revision", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { revision?: string } | null) => {
          if (!body?.revision || body.revision === seen.current) return;
          seen.current = body.revision;
          router.refresh();
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [router]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4">
        <div className="sticky top-0 z-10 -mx-4 mb-6 border-b bg-[#f8f5ef]/95 px-4 py-3 backdrop-blur">
          <h1 className="text-3xl font-semibold leading-snug">Clients</h1>
          <p className="mt-1 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Every customer on the board, including completed and imported history. New intake cards and Trello imports show up here on their own.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="w-full max-w-md">
              <label htmlFor="client-search" className="text-sm font-medium text-zinc-700">
                Search by name or phone
              </label>
              <Input
                id="client-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Elena, or 303-555"
                className="mt-1 h-10 border-zinc-300 bg-white"
                autoComplete="off"
              />
            </div>
            <p className="pb-2 text-sm text-zinc-600">
              {visible.length} {visible.length === 1 ? "client" : "clients"}
              {" · "}
              {orders} {orders === 1 ? "order" : "orders"}
            </p>
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            {clients.length === 0
              ? "No clients yet. Cards from the board and from the Trello import show up here."
              : "No client matches that name or phone."}
          </p>
        ) : (
          <div className="space-y-6">
            {visible.map((client) => (
              <ClientSection key={client.key} client={client} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ClientSection({ client }: { client: ClientEntry }) {
  const extraPhones = client.phones.slice(1);
  const extraEmails = client.emails.slice(1);
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <header className="border-b bg-[#f7f3ea] px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-2xl font-semibold leading-snug">{client.name}</h2>
          <span className="text-sm text-muted-foreground">
            {client.orders.length} {client.orders.length === 1 ? "order" : "orders"}
          </span>
        </div>
        <p className="mt-1 text-sm text-zinc-700">
          {client.phone ? (
            <a className="underline" href={`tel:${client.phone}`}>
              {client.phone}
            </a>
          ) : (
            "No phone"
          )}
          {" · "}
          {client.email ? (
            <a className="text-sky-800 underline" href={`mailto:${client.email}`}>
              {client.email}
            </a>
          ) : (
            "No email"
          )}
        </p>
        {extraPhones.length || extraEmails.length ? (
          <p className="mt-1 text-sm text-zinc-600">
            Also {extraPhones.join(", ")}
            {extraPhones.length && extraEmails.length ? " · " : ""}
            {extraEmails.join(", ")}
          </p>
        ) : null}
        {client.note ? <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-600">{client.note}</p> : null}
      </header>
      {client.orders.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">No work orders under this name.</p>
      ) : (
        <>
        <div className="divide-y md:hidden">
          {client.orders.map((order) => (
            <div key={order.id} className="space-y-1 px-4 py-3 text-sm">
              <Link href={boardCardHref(order.id)} className="font-medium underline">
                {order.workOrderNumber ? `W.O. ${order.workOrderNumber}` : "Open card"}
              </Link>
              <p className="leading-snug text-zinc-600">
                {order.invoiceNumber ? `Inv. ${order.invoiceNumber}` : "No invoice"}
                {order.pieceIndex ? ` · ${order.pieceIndex}/${order.pieceCount || 1}` : ""}
                {order.size ? ` · ${formatDimensionDisplay(order.size)}` : ""}
              </p>
              <p className="line-clamp-3">{order.description || "No description"}</p>
              <p className="text-zinc-600">
                Created {formatRecordDate(order.createdAt)}
                {" · Due "}
                {order.dueDate ? formatRecordDate(order.dueDate) : "—"}
              </p>
              <p>
                {order.listName}
                <span className="text-zinc-600">
                  {" · "}
                  {order.archived ? "Archived" : "Open"}
                  {order.historical ? " · History" : ""}
                </span>
              </p>
            </div>
          ))}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-sm font-medium text-zinc-600">
              <tr>
                <th className="px-4 py-2 font-medium">Order</th>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {client.orders.map((order) => (
                <tr key={order.id} className="border-t">
                  <td className="px-4 py-3">
                    <Link href={boardCardHref(order.id)} className="font-medium underline">
                      {order.workOrderNumber ? `W.O. ${order.workOrderNumber}` : "Open card"}
                    </Link>
                    <div className="text-sm leading-snug text-zinc-600">
                      {order.invoiceNumber ? `Inv. ${order.invoiceNumber}` : "No invoice"}
                      {order.pieceIndex ? ` · ${order.pieceIndex}/${order.pieceCount || 1}` : ""}
                      {order.size ? ` · ${formatDimensionDisplay(order.size)}` : ""}
                    </div>
                  </td>
                  <td className="max-w-xs px-4 py-3">
                    <p className="line-clamp-2" title={order.description || undefined}>
                      {order.description || "—"}
                    </p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatRecordDate(order.createdAt)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{order.dueDate ? formatRecordDate(order.dueDate) : "—"}</td>
                  <td className="px-4 py-3">
                    <div>{order.listName}</div>
                    <div className="text-sm text-zinc-600">
                      {order.archived ? "Archived" : "Open"}
                      {order.historical ? " · History" : ""}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}
