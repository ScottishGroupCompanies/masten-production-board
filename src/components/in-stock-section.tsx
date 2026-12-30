"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { toggleInStockPull } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InStockLine } from "@/lib/board-types";
import { OrderingCardLink } from "@/components/ordering-card-modal";
import { StackedFrameNote } from "@/components/stacked-frame-warning";
import { formatShopDate, formatStamp } from "@/lib/format";
import { materialCodeMatches } from "@/lib/board-search";
import { unpulledCount } from "@/lib/in-stock";
import { canonicalVendorName } from "@/lib/vendor-aliases";
import { formatDimensionDisplay } from "@/lib/dimension-display";

export function InStockSection({
  lines,
  query,
  canEdit,
  onOpenCard,
}: {
  lines: InStockLine[];
  query: string;
  canEdit: boolean;
  onOpenCard: (id: string) => void;
}) {
  const [stockQuery, setStockQuery] = useState(query);
  const matched = useMemo(() => filterInStockLines(lines, stockQuery), [lines, stockQuery]);
  const remaining = unpulledCount(lines);
  return (
    <section aria-labelledby="in-stock-heading">
      <div className="print:hidden">
      <Input
        value={stockQuery}
        onChange={(event) => setStockQuery(event.target.value)}
        placeholder="Material code or customer"
        aria-label="Search in stock"
        className="mb-4 h-11 max-w-xl"
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="in-stock-heading" className="text-3xl font-semibold leading-snug">
            In Stock
          </h2>
          <p className="mt-1 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Mats and fillets already in stock on active orders. Mark each one Pulled after it is taken from stored mats and put in the active orders area.
            {canEdit ? "" : " You can look, and you cannot mark anything pulled."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-zinc-800">
            {remaining} unpulled · {lines.length} total
          </p>
          <Button
            type="button"
            variant="outline"
            className="no-print h-11"
            onClick={() => {
              document.documentElement.dataset.print = "in-stock";
              window.print();
            }}
          >
            Print
          </Button>
        </div>
      </div>
      {matched.length === 0 ? (
        <p className="mt-6 rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          {query.trim()
            ? "No in-stock mat or fillet on this list matches that search."
            : "No mats or fillets are In Stock on an active order."}
        </p>
      ) : (
        <div className="mt-6 overflow-hidden rounded-xl border bg-card">
          <header className="flex items-center justify-between border-b bg-[#f7f3ea] px-4 py-3">
            <h3 className="text-2xl font-semibold leading-snug">Pull list</h3>
            <span className="text-sm text-muted-foreground">
              {unpulledCount(matched)} unpulled · {matched.length} lines
            </span>
          </header>
          <div className="divide-y lg:hidden print:hidden">
            {matched.map((line) => (
              <InStockCard key={line.materialId} line={line} vendors={matched.map((item) => item.vendor)} canEdit={canEdit} onOpenCard={onOpenCard} />
            ))}
          </div>
          <div className="hidden overflow-x-auto lg:block print:hidden">
            <table className="w-full text-left text-sm">
              <thead className="text-sm font-medium text-zinc-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Item</th>
                  <th className="px-4 py-2 font-medium">Kind</th>
                  <th className="px-4 py-2 font-medium">Size</th>
                  <th className="px-4 py-2 font-medium">Job</th>
                  <th className="px-4 py-2 font-medium">Due</th>
                  <th className="px-4 py-2 font-medium">Pull</th>
                </tr>
              </thead>
              <tbody>
                {matched.map((line) => (
                  <InStockRow key={line.materialId} line={line} vendors={matched.map((item) => item.vendor)} canEdit={canEdit} onOpenCard={onOpenCard} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>
      <div className="print-only print-in-stock mt-4 hidden">
        <h1 className="text-2xl font-semibold">In Stock pull list</h1>
        <p className="mt-1 text-sm">
          {unpulledCount(matched)} unpulled · {matched.length} mats and fillets on active orders
        </p>
        <table className="print-table mt-4 w-full border-collapse text-left text-xs">
          <thead>
            <tr>
              <th>Pull</th>
              <th>Item</th>
              <th>Vendor</th>
              <th>Kind</th>
              <th>Size</th>
              <th>Inventory</th>
              <th>Notes</th>
              <th>W.O.</th>
              <th>Invoice</th>
              <th>Customer</th>
              <th>List</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {matched.map((line) => (
              <tr key={`print-${line.materialId}`}>
                <td>{line.pulled ? "Pulled" : "Unpulled"}</td>
                <td>{line.itemCode}</td>
                <td>{canonicalVendorName(line.vendor, lines.map((item) => item.vendor))}</td>
                <td>{line.kindLabel}</td>
                <td>{formatDimensionDisplay(line.orderSize)}</td>
                <td>{line.inventoryHint ?? "—"}</td>
                <td>{[line.shareNote, line.sbMatNote, line.stackedWarning ? "This may be a stacked frame. Please measure before ordering" : null].filter(Boolean).join(" ") || "—"}</td>
                <td>{line.workOrderNumber ?? "—"}</td>
                <td>{line.invoiceNumber ?? "—"}</td>
                <td>{line.customerName}</td>
                <td>{line.listName}</td>
                <td>{line.dueDate ? formatShopDate(line.dueDate) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function InStockCard({ line, vendors, canEdit, onOpenCard }: { line: InStockLine; vendors: string[]; canEdit: boolean; onOpenCard: (id: string) => void }) {
  return (
    <div className={`space-y-2 px-4 py-3 text-sm ${line.pulled ? "bg-zinc-50" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{line.itemCode}</p>
          <p className="text-zinc-600">
            {canonicalVendorName(line.vendor, vendors)} · {line.kindLabel} · {formatDimensionDisplay(line.orderSize)}
          </p>
          {line.inventoryHint ? <p className="text-zinc-600">Inventory: {line.inventoryHint}</p> : null}
          {line.shareNote ? <p className="font-medium text-sky-900">{line.shareNote}</p> : null}
          {line.sbMatNote ? <p className="font-medium text-amber-900">{line.sbMatNote}</p> : null}
          <OrderingCardLink cardId={line.cardId} className="underline" onOpenCard={onOpenCard}>
            {line.customerName}
          </OrderingCardLink>
          {line.stackedWarning ? <StackedFrameNote /> : null}
          <p className="leading-snug text-zinc-600">
            {line.workOrderNumber ? (
              <OrderingCardLink cardId={line.cardId} className="underline" onOpenCard={onOpenCard}>W.O.{line.workOrderNumber}</OrderingCardLink>
            ) : "No W.O."}
            {line.invoiceNumber ? ` · Inv.${line.invoiceNumber}` : ""}
            {line.size ? ` · ${formatDimensionDisplay(line.size)}` : ""}
            {" · "}
            {line.listName}
          </p>
        </div>
        <p className={`shrink-0 ${line.overdue ? "font-semibold text-red-700" : "text-zinc-700"}`}>
          {line.dueDate ? formatShopDate(line.dueDate) : "No due date"}
          {line.overdue ? " overdue" : ""}
        </p>
      </div>
      <PullAction line={line} canEdit={canEdit} />
    </div>
  );
}

function InStockRow({ line, vendors, canEdit, onOpenCard }: { line: InStockLine; vendors: string[]; canEdit: boolean; onOpenCard: (id: string) => void }) {
  return (
    <tr className={`border-t ${line.pulled ? "bg-zinc-50 text-zinc-600" : ""}`}>
      <td className="whitespace-nowrap px-4 py-3 font-medium">{line.itemCode}</td>
      <td className="px-4 py-3">
        {line.kindLabel}
        <div className="text-sm text-zinc-600">{canonicalVendorName(line.vendor, vendors)}</div>
        {line.inventoryHint ? <div className="text-sm text-zinc-600">Inventory: {line.inventoryHint}</div> : null}
        {line.shareNote ? <div className="text-sm font-medium text-sky-900">{line.shareNote}</div> : null}
        {line.sbMatNote ? <div className="text-sm font-medium text-amber-900">{line.sbMatNote}</div> : null}
      </td>
      <td className="px-4 py-3 font-medium">{formatDimensionDisplay(line.orderSize)}</td>
      <td className="px-4 py-3">
        <OrderingCardLink cardId={line.cardId} className="underline" onOpenCard={onOpenCard}>
          {line.customerName}
        </OrderingCardLink>
        {line.stackedWarning ? <StackedFrameNote /> : null}
        <div className="text-sm leading-snug text-zinc-600">
          {line.workOrderNumber ? (
            <OrderingCardLink cardId={line.cardId} className="underline" onOpenCard={onOpenCard}>W.O.{line.workOrderNumber}</OrderingCardLink>
          ) : "No W.O."}
          {line.invoiceNumber ? ` · Inv.${line.invoiceNumber}` : ""}
          {line.pieceCount ? ` · ${line.pieceIndex}/${line.pieceCount}` : ""}
          {line.orderSize !== line.size && line.size ? ` · piece ${formatDimensionDisplay(line.size)}` : ""}
          {" · "}
          {line.listName}
        </div>
      </td>
      <td className={`px-4 py-3 ${line.overdue ? "font-semibold text-red-700" : ""}`}>
        {line.dueDate ? formatShopDate(line.dueDate) : "—"}
        {line.overdue ? " overdue" : ""}
      </td>
      <td className="px-4 py-3 text-right">
        <PullAction line={line} canEdit={canEdit} />
      </td>
    </tr>
  );
}

function PullAction({ line, canEdit }: { line: InStockLine; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const stamp = line.pulledBy ? (
    <p className="text-xs text-zinc-600">
      {line.pulledBy}
      {line.pulledAt ? ` · ${formatStamp(line.pulledAt)}` : ""}
    </p>
  ) : null;
  if (!canEdit) {
    return (
      <div>
        <p className="text-sm font-medium">{line.pulled ? "Pulled" : "Unpulled"}</p>
        {stamp}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <Button
        size="sm"
        variant={line.pulled ? "secondary" : "default"}
        aria-pressed={line.pulled}
        disabled={pending}
        className="h-11 w-full lg:h-9 lg:w-auto"
        onClick={() => {
          startTransition(async () => {
            const result = await toggleInStockPull(line.materialId, line.cardId);
            if (!result.ok) toast.error(result.error);
            else toast.success(line.pulled ? "Marked Unpulled" : "Marked Pulled");
            router.refresh();
          });
        }}
      >
        {line.pulled ? "Pulled" : "Mark pulled"}
      </Button>
      {stamp}
    </div>
  );
}

function filterInStockLines(lines: InStockLine[], query: string): InStockLine[] {
  const text = query.trim().toLowerCase();
  if (!text) return lines;
  return lines.filter(
    (line) =>
      line.customerName.toLowerCase().includes(text) ||
      materialCodeMatches(line.itemCode, query) ||
      line.vendor.toLowerCase().includes(text),
  );
}
