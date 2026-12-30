"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setReceivingStatus } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { STOCK_STATUSES, statusLabel } from "@/data/board-schema";
import type { OrderLine } from "@/lib/board-types";
import { materialCodeMatches } from "@/lib/board-search";
import { formatStamp } from "@/lib/format";
import { OrderingCardLink } from "@/components/ordering-card-modal";
import { StackedFrameNote } from "@/components/stacked-frame-warning";
import { metalHereLabel } from "@/lib/metal-frame";
import { canonicalVendorName, vendorMatchKey } from "@/lib/vendor-aliases";
import { formatDimensionDisplay } from "@/lib/dimension-display";

function orderedShopDate(iso: string | null): string {
  if (!iso) return "No order date";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "No order date";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(date);
}

export function OrderedHistory({ lines, canEdit, onOpenCard }: { lines: OrderLine[]; canEdit: boolean; onOpenCard: (id: string) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [vendorFilter, setVendorFilter] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [batchStatus, setBatchStatus] = useState("here");
  const [pending, startTransition] = useTransition();
  const spellings = lines.map((line) => line.vendor);
  const matched = useMemo(() => filterHistory(lines, query, from, to, vendorFilter, spellings), [lines, query, from, to, vendorFilter, spellings]);
  const showAllBatches = Boolean(query.trim() || from || to);
  const groups = useMemo(() => groupHistory(matched, spellings, showAllBatches), [matched, spellings, showAllBatches]);
  const vendorChoices = useMemo(() => groupHistory(lines, spellings, true).map((group) => group.vendor), [lines, spellings]);

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function apply(ids: string[], status: string) {
    const items = lines.filter((line) => ids.includes(line.materialId)).map((line) => ({
      materialId: line.materialId,
      cardId: line.cardId,
      manual: line.manual,
    }));
    if (!items.length) return;
    startTransition(async () => {
      const result = await setReceivingStatus(items, status);
      if (!result.ok) toast.error(result.error);
      else toast.success("Status updated");
      setSelected([]);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="ordered-history-heading">
      <div className="history-screen">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="ordered-history-heading" className="text-3xl font-semibold leading-snug">Ordered History</h2>
            <p className="mt-1 max-w-2xl text-base leading-relaxed text-muted-foreground">
              Lines already marked ordered, grouped by vendor and the Denver date they were ordered.
              {canEdit ? "" : " You can look and print, and you cannot change a status."}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="no-print h-11"
            onClick={() => {
              document.documentElement.dataset.print = "history";
              window.print();
            }}
          >
            Print / Save as PDF
          </Button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="W.O., customer, code, vendor, or note" aria-label="Search ordered history" className="h-11" />
          <select
            className="h-11 rounded-lg border border-input bg-transparent px-2.5 text-base"
            value={vendorFilter}
            onChange={(event) => setVendorFilter(event.target.value)}
            aria-label="Filter history by vendor"
          >
            <option value="">All vendors</option>
            {vendorChoices.map((vendor) => (
              <option key={vendor} value={vendor}>{vendor}</option>
            ))}
          </select>
          <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Ordered from" className="h-11" />
          <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Ordered to" className="h-11" />
        </div>
        {canEdit ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              className="h-11 rounded-lg border border-input bg-transparent px-2.5 text-base"
              value={batchStatus}
              onChange={(event) => setBatchStatus(event.target.value)}
              aria-label="Batch status"
            >
              {STOCK_STATUSES.map((status) => (
                <option key={status.id} value={status.id}>{status.label}</option>
              ))}
            </select>
            <Button type="button" className="h-11" disabled={pending || selected.length === 0} onClick={() => apply(selected, batchStatus)}>
              Set status for {selected.length} selected
            </Button>
          </div>
        ) : null}
        {groups.length === 0 ? (
          <p className="mt-6 rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">No ordered lines match that search.</p>
        ) : (
          <div className="mt-6 space-y-6">
            {groups.map((group) => (
              <section key={group.vendor} className="overflow-hidden rounded-xl border bg-card">
                <header className="border-b bg-[#f7f3ea] px-4 py-3">
                  <h3 className="text-2xl font-semibold leading-snug">{group.vendor}</h3>
                  {group.hiddenBatches > 0 ? (
                    <p className="text-sm text-zinc-700">
                      Showing latest batch, {group.hiddenBatches} older batch{group.hiddenBatches === 1 ? "" : "es"} hidden; use date range to see older
                    </p>
                  ) : null}
                </header>
                {group.dates.map((batch) => (
                  <div key={`${group.vendor}-${batch.date}`} className="border-b last:border-b-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50 px-4 py-2">
                      <p className="font-medium">{batch.date}</p>
                      {canEdit ? (
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={batch.lines.every((line) => selected.includes(line.materialId))}
                            onChange={(event) => {
                              const ids = batch.lines.map((line) => line.materialId);
                              setSelected((current) => event.target.checked
                                ? [...new Set([...current, ...ids])]
                                : current.filter((id) => !ids.includes(id)));
                            }}
                          />
                          Select all
                        </label>
                      ) : null}
                    </div>
                    <div className="divide-y">
                      {batch.lines.map((line) => (
                        <div key={line.materialId} className="space-y-2 px-4 py-3 text-sm">
                          <div className="flex items-start gap-3">
                            {canEdit ? (
                              <input
                                type="checkbox"
                                className="mt-1"
                                checked={selected.includes(line.materialId)}
                                onChange={() => toggle(line.materialId)}
                                aria-label={`Select ${line.itemCode}`}
                              />
                            ) : null}
                            <div className="min-w-0 flex-1">
                              <p className="font-medium">
                                {line.itemCode}
                                {line.manual ? <span className="ml-2 rounded-md bg-zinc-200 px-1.5 py-0.5 text-xs font-semibold">Manual</span> : null}
                              </p>
                              <p className="text-zinc-600">{line.kindLabel} · {formatDimensionDisplay(line.orderSize)}</p>
                              {line.cardId ? (
                                <OrderingCardLink cardId={line.cardId} className="font-medium underline" onOpenCard={onOpenCard}>{line.customerName}</OrderingCardLink>
                              ) : (
                                <p className="font-medium">{line.customerName}</p>
                              )}
                              <p className="text-zinc-600">
                                {line.cardId && line.workOrderNumber ? (
                                  <OrderingCardLink cardId={line.cardId} className="underline" onOpenCard={onOpenCard}>W.O. {line.workOrderNumber}</OrderingCardLink>
                                ) : line.workOrderNumber ? `W.O. ${line.workOrderNumber}` : "No W.O."}
                              </p>
                              {line.note ? <p>{line.note}</p> : null}
                              {line.stackedWarning ? <StackedFrameNote /> : null}
                              <p className="text-zinc-600">
                                {metalHereLabel(line.stockStatus, line.metalFrame) ?? statusLabel(line.stockStatus)}
                                {line.orderedBy ? ` · ${line.orderedBy}` : ""}
                                {line.orderedAt ? ` · ${formatStamp(line.orderedAt)}` : ""}
                              </p>
                            </div>
                          </div>
                          {canEdit ? (
                            <select
                              className="h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-base"
                              value={line.stockStatus}
                              disabled={pending}
                              aria-label={`Status for ${line.itemCode}`}
                              onChange={(event) => apply([line.materialId], event.target.value)}
                            >
                              {STOCK_STATUSES.map((status) => (
                                <option key={status.id} value={status.id}>{status.label}</option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
      <div className="print-only print-history mt-4 hidden">
        <h1 className="text-2xl font-semibold">Ordered History</h1>
        {groups.map((group) => (
          <section key={`print-${group.vendor}`} className="print-vendor mt-4">
            <h2 className="text-xl font-semibold">{group.vendor}</h2>
            {group.dates.map((batch) => (
              <div key={`print-${group.vendor}-${batch.date}`} className="mt-3">
                <h3 className="font-medium">{batch.date}</h3>
                <table className="print-table mt-2 w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Kind</th>
                      <th>Size / qty</th>
                      <th>W.O.</th>
                      <th>Customer</th>
                      <th>Status</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batch.lines.map((line) => (
                      <tr key={`print-${line.materialId}`}>
                        <td>{line.itemCode}</td>
                        <td>{line.kindLabel}</td>
                        <td>{formatDimensionDisplay(line.orderSize)}</td>
                        <td>{line.workOrderNumber ?? "—"}</td>
                        <td>{line.customerName}</td>
                        <td>{metalHereLabel(line.stockStatus, line.metalFrame) ?? statusLabel(line.stockStatus)}</td>
                        <td>{[line.note, line.shareNote, line.sbMatNote, line.stackedWarning ? "This may be a stacked frame. Please measure before ordering" : null].filter(Boolean).join(" ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        ))}
      </div>
    </section>
  );
}

function filterHistory(lines: OrderLine[], query: string, from: string, to: string, vendorFilter: string, spellings: string[]): OrderLine[] {
  const text = query.trim().toLowerCase();
  return lines.filter((line) => {
    const date = orderedShopDate(line.orderedAt);
    if (from && date < from) return false;
    if (to && date > to) return false;
    if (vendorFilter && canonicalVendorName(line.vendor, spellings) !== vendorFilter) return false;
    if (!text) return true;
    return (
      line.customerName.toLowerCase().includes(text) ||
      materialCodeMatches(line.itemCode, query) ||
      (line.workOrderNumber ?? "").toLowerCase().includes(text) ||
      line.vendor.toLowerCase().includes(text) ||
      canonicalVendorName(line.vendor).toLowerCase().includes(text) ||
      (line.note ?? "").toLowerCase().includes(text)
    );
  });
}

function groupHistory(lines: OrderLine[], spellings: string[], showAllBatches: boolean) {
  const vendors = new Map<string, OrderLine[]>();
  for (const line of lines) {
    const key = vendorMatchKey(line.vendor) || line.vendor;
    const bucket = vendors.get(key) ?? [];
    bucket.push(line);
    vendors.set(key, bucket);
  }
  return [...vendors.values()].map((group) => {
    const dates = new Map<string, OrderLine[]>();
    for (const line of group) {
      const date = orderedShopDate(line.orderedAt);
      const bucket = dates.get(date) ?? [];
      bucket.push(line);
      dates.set(date, bucket);
    }
    const batches = [...dates.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, batch]) => ({ date, lines: batch }));
    const visible = showAllBatches ? batches : batches.slice(0, 1);
    return {
      vendor: canonicalVendorName(group[0]?.vendor ?? "", spellings),
      hiddenBatches: showAllBatches ? 0 : Math.max(0, batches.length - 1),
      dates: visible,
    };
  }).sort((a, b) => a.vendor.localeCompare(b.vendor));
}
