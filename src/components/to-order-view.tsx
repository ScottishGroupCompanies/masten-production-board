"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { changeMaterialStatus, removeManualOrder, toggleManualOrdered, toggleOrdered } from "@/app/actions";
import { InStockSection } from "@/components/in-stock-section";
import { ManualOrderDialog } from "@/components/manual-order-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { statusBucket } from "@/data/board-schema";
import type { InStockLine, OrderLine } from "@/lib/board-types";
import { formatShopDate, formatStamp } from "@/lib/format";
import { materialCodeMatches } from "@/lib/board-search";
import { boardCardHref } from "@/lib/card-navigation";
import { canonicalVendorName, vendorMatchKey, vendorSuggestions } from "@/lib/vendor-aliases";

const VENDOR_ORDER = ["Larson", "Crescent", "Bainbridge", "Artique", "CDNV"];

export function ToOrderView({
  lines,
  inStock,
  revision,
  canEdit,
}: {
  lines: OrderLine[];
  inStock: InStockLine[];
  revision: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [showOrdered, setShowOrdered] = useState(false);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const seen = useRef(revision);
  const visible = lines.filter((line) => statusBucket(line.stockStatus) === (showOrdered ? "on_order" : "to_order"));
  const matched = useMemo(() => filterOrderLines(visible, query), [visible, query]);
  const groups = useMemo(() => groupLines(matched), [matched]);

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
    <div className="h-full overflow-y-auto print:h-auto print:overflow-visible">
      <div className="mx-auto max-w-6xl p-4">
        <div className="to-order-screen">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold leading-snug">To order</h1>
            <p className="mt-1 max-w-2xl text-base leading-relaxed text-muted-foreground">
              Lines that still need to be ordered, grouped by vendor. Frames are included until someone marks them in stock. Glass and foam are not, and discontinued mats are not.
              {canEdit ? "" : " You can look, and you cannot mark anything ordered."}
            </p>
            <p className="mt-2 text-sm">
              <Link href="/inventory" className="underline">
                Open inventory
              </Link>
              {" · leftover mats and fillet stock"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant={showOrdered ? "outline" : "default"} onClick={() => setShowOrdered(false)}>
              To order ({lines.filter((line) => statusBucket(line.stockStatus) === "to_order").length})
            </Button>
            <Button variant={showOrdered ? "default" : "outline"} onClick={() => setShowOrdered(true)}>
              Order Placed ({lines.filter((line) => statusBucket(line.stockStatus) === "on_order").length})
            </Button>
            {canEdit ? (
              <Button type="button" className="h-11" onClick={() => setAdding(true)}>
                Add material
              </Button>
            ) : null}
          </div>
        </div>
        <div className="relative mt-4 max-w-xl">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Material code or customer"
            aria-label="Search materials or customers"
            className="h-11 min-h-11"
          />
        </div>
        {groups.length === 0 ? (
          <p className="mt-10 rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            {query.trim()
              ? "No material or customer on this list matches that search."
              : showOrdered
              ? "Nothing is marked Order Placed on an open job."
              : "Nothing to order. Open jobs are in stock, here, or already on a vendor order. Glass, foam, and discontinued mats stay off this list."}
          </p>
        ) : (
          <div className="mt-6 space-y-6">
            {groups.map((group) => (
              <section key={group.vendor} className="overflow-hidden rounded-xl border bg-card">
                <header className="flex items-center justify-between border-b bg-[#f7f3ea] px-4 py-3">
                  <h2 className="text-2xl font-semibold leading-snug">{group.vendor}</h2>
                  <span className="text-sm text-muted-foreground">{group.lines.length} lines</span>
                </header>
                <div className="divide-y md:hidden">
                  {group.lines.map((line) => (
                    <OrderCard key={line.materialId} line={line} orderedView={showOrdered} canEdit={canEdit} />
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="text-sm font-medium text-zinc-600">
                      <tr>
                        <th className="px-4 py-2 font-medium">Item</th>
                        <th className="px-4 py-2 font-medium">Kind</th>
                        <th className="px-4 py-2 font-medium">Order size</th>
                        <th className="px-4 py-2 font-medium">Job</th>
                        <th className="px-4 py-2 font-medium">Notes</th>
                        <th className="px-4 py-2 font-medium">Due</th>
                        <th className="px-4 py-2 font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {group.lines.map((line) => (
                        <OrderRow key={line.materialId} line={line} orderedView={showOrdered} canEdit={canEdit} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </div>
        )}
        </div>
        <InStockSection lines={inStock} query={query} canEdit={canEdit} />
        <ManualOrderDialog
          open={adding}
          onClose={() => setAdding(false)}
          vendors={vendorSuggestions([...lines, ...inStock].map((line) => line.vendor))}
        />
      </div>
    </div>
  );
}

function OrderCard({ line, orderedView, canEdit }: { line: OrderLine; orderedView: boolean; canEdit: boolean }) {
  return (
    <div className="space-y-2 px-4 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {line.itemCode}
            {line.manual ? <span className="ml-2 rounded-md bg-zinc-200 px-1.5 py-0.5 text-xs font-semibold text-zinc-800">Manual</span> : null}
          </p>
          <p className="text-zinc-600">{line.kindLabel} · order {line.orderSize}</p>
          {line.cardId ? (
            <Link href={boardCardHref(line.cardId)} className="font-medium underline">{line.customerName}</Link>
          ) : (
            <p className="font-medium">{line.customerName}</p>
          )}
          <p className="leading-snug text-zinc-600">
            {line.workOrderNumber ? `W.O.${line.workOrderNumber}` : "No W.O."}
            {line.invoiceNumber ? ` · Inv.${line.invoiceNumber}` : ""}
            {line.size ? ` · ${line.size}` : ""}
            {" · "}{line.listName}
          </p>
          {line.note ? <p className="text-sm text-zinc-700">{line.note}</p> : null}
          <MatNotes shareNote={line.shareNote} sbMatNote={line.sbMatNote} />
        </div>
        <p className={`shrink-0 ${line.overdue ? "font-semibold text-red-700" : "text-zinc-700"}`}>
          {line.dueDate ? formatShopDate(line.dueDate) : "No due date"}
          {line.overdue ? " overdue" : ""}
        </p>
      </div>
      <OrderAction line={line} orderedView={orderedView} canEdit={canEdit} />
    </div>
  );
}

function OrderRow({ line, orderedView, canEdit }: { line: OrderLine; orderedView: boolean; canEdit: boolean }) {
  return (
    <tr className="border-t">
      <td className="px-4 py-3 font-medium">
        {line.itemCode}
        {line.manual ? <div className="mt-1 inline-flex rounded-md bg-zinc-200 px-1.5 py-0.5 text-xs font-semibold text-zinc-800">Manual</div> : null}
      </td>
      <td className="px-4 py-3">{line.kindLabel}</td>
      <td className="px-4 py-3 font-medium">{line.orderSize}</td>
      <td className="px-4 py-3">
        {line.cardId ? (
          <Link href={boardCardHref(line.cardId)} className="font-medium underline">{line.customerName}</Link>
        ) : (
          <span className="font-medium">{line.customerName}</span>
        )}
        <div className="text-sm leading-snug text-zinc-600">
          {line.workOrderNumber ? `W.O.${line.workOrderNumber}` : "No W.O."}
          {line.invoiceNumber ? ` · Inv.${line.invoiceNumber}` : ""}
          {line.pieceCount ? ` · ${line.pieceIndex}/${line.pieceCount}` : ""}
          {line.orderSize !== line.size && line.size ? ` · piece ${line.size}` : ""}
          {" · "}{line.listName}
        </div>
      </td>
      <td className="px-4 py-3">
        {line.note ? <p className="text-sm text-zinc-700">{line.note}</p> : null}
        <MatNotes shareNote={line.shareNote} sbMatNote={line.sbMatNote} />
      </td>
      <td className={`px-4 py-3 ${line.overdue ? "font-semibold text-red-700" : ""}`}>
        {line.dueDate ? formatShopDate(line.dueDate) : "—"}
        {line.overdue ? " overdue" : ""}
      </td>
      <td className="px-4 py-3 text-right">
        <OrderAction line={line} orderedView={orderedView} canEdit={canEdit} />
      </td>
    </tr>
  );
}

function OrderAction({ line, orderedView, canEdit }: { line: OrderLine; orderedView: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div>
        {!canEdit ? (
          line.orderedBy ? (
            <p className="text-xs text-zinc-600">
              {line.orderedBy}
              {line.orderedAt ? ` · ${formatStamp(line.orderedAt)}` : ""}
            </p>
          ) : null
        ) : line.stockStatus === "ordered" ? (
          <div className="space-y-1">
            <Button
              size="sm"
              variant="secondary"
              aria-pressed
              disabled={pending}
              className="h-11 w-full md:h-7 md:w-auto"
              onClick={() => {
                startTransition(async () => {
                  const result = line.manual
                    ? await toggleManualOrdered(line.materialId)
                    : await toggleOrdered(line.materialId, line.cardId);
                  if (!result.ok) toast.error(result.error);
                  else toast.success("Order mark cleared");
                  router.refresh();
                });
              }}
            >
              Undo order
            </Button>
            {line.orderedBy ? (
              <p className="text-xs text-zinc-600">
                {line.orderedBy}
                {line.orderedAt ? ` · ${formatStamp(line.orderedAt)}` : ""}
              </p>
            ) : null}
            {line.manual ? (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                className="h-11 w-full md:h-7 md:w-auto"
                onClick={() => {
                  startTransition(async () => {
                    const result = await removeManualOrder(line.materialId);
                    if (!result.ok) toast.error(result.error);
                    else toast.success("Removed");
                    router.refresh();
                  });
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ) : (
          <Button
            size="sm"
            disabled={pending}
            className="h-11 w-full md:h-7 md:w-auto"
            onClick={() => {
              startTransition(async () => {
                const result = line.manual
                  ? orderedView
                    ? await removeManualOrder(line.materialId)
                    : await toggleManualOrdered(line.materialId)
                  : orderedView
                    ? await changeMaterialStatus(line.materialId, "here", line.cardId)
                    : await toggleOrdered(line.materialId, line.cardId);
                if (!result.ok) toast.error(result.error);
                else toast.success(line.manual && orderedView ? "Removed" : orderedView ? "Marked here" : "Marked Order Placed");
                router.refresh();
              });
            }}
          >
            {line.manual && orderedView ? "Remove" : orderedView ? "Mark here" : "Mark ordered"}
          </Button>
        )}
        {canEdit && line.manual && !orderedView ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            className="mt-1 h-11 w-full md:h-7 md:w-auto"
            onClick={() => {
              startTransition(async () => {
                const result = await removeManualOrder(line.materialId);
                if (!result.ok) toast.error(result.error);
                else toast.success("Removed");
                router.refresh();
              });
            }}
          >
            Remove
          </Button>
        ) : null}
    </div>
  );
}

function MatNotes({ shareNote, sbMatNote }: { shareNote: string | null; sbMatNote: string | null }) {
  if (!shareNote && !sbMatNote) return <span className="text-sm text-zinc-500">—</span>;
  return (
    <div className="mt-1 space-y-1">
      {shareNote ? <p className="text-sm font-medium text-sky-900">{shareNote}</p> : null}
      {sbMatNote ? <p className="text-sm font-medium text-amber-900">{sbMatNote}</p> : null}
    </div>
  );
}

function filterOrderLines(lines: OrderLine[], query: string): OrderLine[] {
  const text = query.trim().toLowerCase();
  if (!text) return lines;
  return lines.filter((line) =>
    line.customerName.toLowerCase().includes(text) ||
    materialCodeMatches(line.itemCode, query) ||
    (line.workOrderNumber ?? "").toLowerCase().includes(text) ||
    (line.note ?? "").toLowerCase().includes(text),
  );
}

function groupLines(lines: OrderLine[]) {
  const map = new Map<string, OrderLine[]>();
  for (const line of lines) {
    const key = vendorMatchKey(line.vendor) || line.vendor;
    const bucket = map.get(key) ?? [];
    bucket.push(line);
    map.set(key, bucket);
  }
  return [...map.entries()]
    .map(([, group]) => ({
      vendor: canonicalVendorName(group[0]?.vendor ?? "", group.map((line) => line.vendor)),
      lines: group,
    }))
    .sort((a, b) => {
      const ai = VENDOR_ORDER.indexOf(a.vendor);
      const bi = VENDOR_ORDER.indexOf(b.vendor);
      if (ai === -1 && bi === -1) return a.vendor.localeCompare(b.vendor);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
}
