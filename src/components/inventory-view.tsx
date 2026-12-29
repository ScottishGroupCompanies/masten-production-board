"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  addInventoryPiece,
  editInventoryPiece,
  removeInventoryPiece,
  restoreInventoryPiece,
  markInventoryPieceUsed,
} from "@/app/inventory-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  groupReservedInventory,
  inventoryItemMatches,
  inventoryNoteLines,
  inventorySizeText,
  isReservationNoteLine,
  reservedPieceCount,
  type InventoryItem,
  type InventoryKind,
  type InventoryWrite,
  type ReservedGroup,
  type ReservedOrderLookup,
} from "@/lib/inventory-model";
import { formatDimensionDisplay } from "@/lib/dimension-display";

const MAT_VENDORS = ["Crescent", "Bainbridge", "Artique"];
const FILLET_VENDORS = ["Larson", "CDNV", "DC"];

type Draft = {
  kind: InventoryKind;
  vendor: string;
  code: string;
  description: string;
  availability: string;
  width: string;
  height: string;
  sizeLabel: string;
  pieces: string;
  stickLengths: string;
  totalFootage: string;
  location: string;
  notes: string;
};

const emptyDraft = (kind: InventoryKind): Draft => ({
  kind,
  vendor: kind === "mat" ? "Crescent" : "Larson",
  code: "",
  description: "",
  availability: "available",
  width: "",
  height: "",
  sizeLabel: "",
  pieces: "",
  stickLengths: "",
  totalFootage: "",
  location: "",
  notes: "",
});

function draftFrom(item: InventoryItem): Draft {
  return {
    kind: item.kind,
    vendor: item.vendor,
    code: item.code,
    description: item.description,
    availability: item.availability,
    width: item.width,
    height: item.height,
    sizeLabel: item.sizeLabel,
    pieces: item.pieces == null ? "" : String(item.pieces),
    stickLengths: item.stickLengths,
    totalFootage: item.totalFootage,
    location: item.location,
    notes: item.notes,
  };
}

function writeFrom(draft: Draft): InventoryWrite {
  return {
    kind: draft.kind,
    vendor: draft.vendor,
    code: draft.code,
    description: draft.description,
    availability: draft.availability,
    width: draft.width,
    height: draft.height,
    sizeLabel: draft.sizeLabel || (draft.width && draft.height ? `${draft.width} x ${draft.height}` : ""),
    pieces: draft.pieces,
    stickLengths: draft.stickLengths,
    totalFootage: draft.totalFootage,
    location: draft.location,
    notes: draft.notes,
  };
}

export function InventoryView({
  items,
  orders,
  canEdit,
}: {
  items: InventoryItem[];
  orders: ReservedOrderLookup[];
  canEdit: boolean;
}) {
  const [kind, setKind] = useState<InventoryKind>("mat");
  const [query, setQuery] = useState("");
  const [showUsed, setShowUsed] = useState(false);
  const [reservedView, setReservedView] = useState(false);
  const [editor, setEditor] = useState<Draft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [using, setUsing] = useState<InventoryItem | null>(null);
  const [deleting, setDeleting] = useState<InventoryItem | null>(null);

  const visible = useMemo(() => {
    return items.filter((item) => {
      if (item.kind !== kind) return false;
      if (!showUsed && item.status === "used") return false;
      return inventoryItemMatches(item, query);
    });
  }, [items, kind, query, showUsed]);

  const mats = items.filter((item) => item.kind === "mat" && item.status === "in_stock").length;
  const fillets = items.filter((item) => item.kind === "fillet" && item.status === "in_stock").length;
  const printItems = items.filter((item) => item.kind === kind && (showUsed || item.status === "in_stock"));
  const reservedGroups = useMemo(() => groupReservedInventory(items, orders, query), [items, orders, query]);
  const reservedCount = reservedPieceCount(reservedGroups);
  const reservedTotal = reservedPieceCount(groupReservedInventory(items, orders));

  return (
    <div className="h-full overflow-y-auto print:h-auto print:overflow-visible">
      <div className="mx-auto max-w-6xl p-4">
        <div className="inventory-screen">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-semibold leading-snug">Inventory</h1>
              <p className="mt-1 max-w-2xl text-base leading-relaxed text-muted-foreground">
                Leftover mats and fillet stock on hand. Each mat row is one physical piece. Discontinued codes can only be used from this stock.
                {canEdit ? "" : " You can look and print, and you cannot change inventory."}
              </p>
              <p className="mt-2 text-sm">
                <Link href="/to-order" className="underline">
                  Back to To order
                </Link>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-zinc-800">
                {mats} mats · {fillets} fillets
              </p>
              {canEdit ? (
                <Button
                  type="button"
                  className="h-11"
                  onClick={() => {
                    setEditingId(null);
                    setEditor(emptyDraft(kind));
                  }}
                >
                  Add piece
                </Button>
              ) : null}
              <Button type="button" variant="outline" className="no-print h-11" onClick={() => window.print()}>
                Print
              </Button>
            </div>
          </div>

          <Tabs value={kind} onValueChange={(value) => setKind(value as InventoryKind)} className="mt-6">
            <TabsList className="h-11">
              <TabsTrigger value="mat" className="h-10 px-4">
                Mats
              </TabsTrigger>
              <TabsTrigger value="fillet" className="h-10 px-4">
                Fillets
              </TabsTrigger>
            </TabsList>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  reservedView
                    ? "W.O., customer, code, or note"
                    : kind === "mat"
                      ? "Mat code, vendor, or size"
                      : "Fillet number, color, or location"
                }
                aria-label="Search inventory"
                className="h-11 min-h-11 max-w-xl"
              />
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={showUsed} onCheckedChange={(checked) => setShowUsed(Boolean(checked))} />
                Show used
              </label>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {reservedView ? (
                <Button type="button" variant="outline" className="h-11" onClick={() => setReservedView(false)}>
                  Back to full inventory
                </Button>
              ) : (
                <Button type="button" className="h-11" onClick={() => setReservedView(true)}>
                  Reserved Mats ({reservedTotal})
                </Button>
              )}
              {reservedView ? (
                <p className="text-sm font-medium text-zinc-800">
                  {reservedCount} reserved piece{reservedCount === 1 ? "" : "s"} · {reservedGroups.length} work order
                  {reservedGroups.length === 1 ? "" : "s"}
                </p>
              ) : null}
            </div>
            {reservedView ? (
              <ReservedList
                groups={reservedGroups}
                query={query}
                canEdit={canEdit}
                onEdit={(item) => {
                  setEditingId(item.id);
                  setEditor(draftFrom(item));
                }}
                onUse={setUsing}
                onDelete={setDeleting}
              />
            ) : null}
            <TabsContent value="mat" className={`mt-4 ${reservedView ? "hidden" : ""}`}>
              <InventoryList
                items={visible}
                kind="mat"
                query={query}
                canEdit={canEdit}
                onEdit={(item) => {
                  setEditingId(item.id);
                  setEditor(draftFrom(item));
                }}
                onUse={setUsing}
                onDelete={setDeleting}
              />
            </TabsContent>
            <TabsContent value="fillet" className={`mt-4 ${reservedView ? "hidden" : ""}`}>
              <InventoryList
                items={visible}
                kind="fillet"
                query={query}
                canEdit={canEdit}
                onEdit={(item) => {
                  setEditingId(item.id);
                  setEditor(draftFrom(item));
                }}
                onUse={setUsing}
                onDelete={setDeleting}
              />
            </TabsContent>
          </Tabs>
        </div>

        <div className="print-only mt-4 hidden">
          {reservedView ? (
            <ReservedPrint groups={reservedGroups} />
          ) : (
            <>
          <h1 className="text-2xl font-semibold">{kind === "mat" ? "Mat inventory" : "Fillet inventory"}</h1>
          <p className="mt-1 text-sm">{printItems.length} pieces</p>
          <table className="print-table mt-4 w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                <th>Code</th>
                <th>Vendor</th>
                {kind === "mat" ? <th>Size</th> : <th>Width / pieces / footage</th>}
                {kind === "fillet" ? <th>Location</th> : null}
                <th>Availability</th>
                <th>Notes</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {printItems.map((item) => (
                <tr key={`print-${item.id}`}>
                  <td>{item.code}</td>
                  <td>{item.vendor}</td>
                  <td>{inventorySizeText(item)}</td>
                  {kind === "fillet" ? <td>{item.location || "—"}</td> : null}
                  <td>{item.availability === "discontinued" ? "Discontinued" : "Available"}</td>
                  <td>{[item.usedFor, item.notes].filter(Boolean).join(" · ") || "—"}</td>
                  <td>{item.status === "used" ? "Used" : "In stock"}</td>
                </tr>
              ))}
            </tbody>
          </table>
            </>
          )}
        </div>
      </div>

      <PieceDialog
        draft={editor}
        editing={Boolean(editingId)}
        onClose={() => {
          setEditor(null);
          setEditingId(null);
        }}
        onSave={async (draft) => {
          const result = editingId ? await editInventoryPiece(editingId, writeFrom(draft)) : await addInventoryPiece(writeFrom(draft));
          if (!result.ok) {
            toast.error(result.error);
            return false;
          }
          toast.success(editingId ? "Piece updated" : "Piece added");
          return true;
        }}
      />
      <UseDialog item={using} onClose={() => setUsing(null)} />
      <DeleteDialog item={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

function ReservedList({
  groups,
  query,
  canEdit,
  onEdit,
  onUse,
  onDelete,
}: {
  groups: ReservedGroup[];
  query: string;
  canEdit: boolean;
  onEdit: (item: InventoryItem) => void;
  onUse: (item: InventoryItem) => void;
  onDelete: (item: InventoryItem) => void;
}) {
  if (groups.length === 0) {
    return (
      <p className="mt-4 rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
        {query.trim() ? "No reserved piece matches that search." : "No mats or fillets are reserved for an order."}
      </p>
    );
  }
  return (
    <div className="mt-4 space-y-4">
      {groups.map((group) => (
        <section key={group.workOrder} className="overflow-hidden rounded-xl border bg-card">
          <header className="border-b bg-[#f7f3ea] px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-2xl font-semibold leading-snug">W.O. {group.workOrder}</h2>
                <p className="text-sm text-zinc-700">
                  {group.invoice ? `Inv ${group.invoice}` : "No invoice"}
                  {group.customer ? ` · ${group.customer}` : ""}
                  {group.listName ? ` · ${group.listName}` : ""}
                </p>
              </div>
              <p className="text-sm text-muted-foreground">
                {group.pieces.length} piece{group.pieces.length === 1 ? "" : "s"}
              </p>
            </div>
            {group.staleHint ? <p className="mt-2 text-sm font-medium text-amber-800">{group.staleHint}</p> : null}
          </header>
          <div className="divide-y">
            {group.pieces.map((piece) => (
              <div key={`${group.workOrder}-${piece.item.id}`} className="space-y-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {piece.item.code}
                      <span className="ml-2 font-normal text-zinc-600">
                        {piece.item.kind === "mat" ? "Mat" : "Fillet"} · {piece.item.vendor}
                      </span>
                    </p>
                    <p className="text-zinc-600">
                      {inventorySizeText(piece.item)}
                      {piece.item.location ? ` · ${piece.item.location}` : ""}
                    </p>
                    <p className="mt-1 inline-flex max-w-full rounded-md bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-950">
                      {piece.note.line}
                    </p>
                    {piece.conflict ? (
                      <p className="mt-1 text-sm font-medium text-amber-800">Possible conflict · reserved for more than one W.O.</p>
                    ) : null}
                    {piece.item.shareNote ? <p className="mt-1 text-sm font-medium text-sky-900">{piece.item.shareNote}</p> : null}
                    {piece.item.sbMatNote ? <p className="mt-1 text-sm font-medium text-amber-900">{piece.item.sbMatNote}</p> : null}
                  </div>
                  <ItemActions item={piece.item} canEdit={canEdit} onEdit={onEdit} onUse={onUse} onDelete={onDelete} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ReservedPrint({ groups }: { groups: ReservedGroup[] }) {
  const count = reservedPieceCount(groups);
  return (
    <>
      <h1 className="text-2xl font-semibold">Reserved mats pull sheet</h1>
      <p className="mt-1 text-sm">
        {count} reserved piece{count === 1 ? "" : "s"} · {groups.length} work order{groups.length === 1 ? "" : "s"}
      </p>
      {groups.map((group) => (
        <section key={`print-${group.workOrder}`} className="mt-4">
          <h2 className="text-lg font-semibold">
            W.O. {group.workOrder}
            {group.invoice ? ` · Inv ${group.invoice}` : ""}
            {group.customer ? ` · ${group.customer}` : ""}
            {group.listName ? ` · ${group.listName}` : ""}
          </h2>
          {group.staleHint ? <p className="text-sm">{group.staleHint}</p> : null}
          <table className="print-table mt-2 w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                <th>Kind</th>
                <th>Code</th>
                <th>Vendor</th>
                <th>Size</th>
                <th>Location</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {group.pieces.map((piece) => (
                <tr key={`print-${group.workOrder}-${piece.item.id}`}>
                  <td>{piece.item.kind === "mat" ? "Mat" : "Fillet"}</td>
                  <td>{piece.item.code}</td>
                  <td>{piece.item.vendor}</td>
                  <td>{inventorySizeText(piece.item)}</td>
                  <td>{piece.item.location || "—"}</td>
                  <td>
                    {piece.note.line}
                    {piece.conflict ? " · Possible conflict" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function InventoryList({
  items,
  kind,
  query,
  canEdit,
  onEdit,
  onUse,
  onDelete,
}: {
  items: InventoryItem[];
  kind: InventoryKind;
  query: string;
  canEdit: boolean;
  onEdit: (item: InventoryItem) => void;
  onUse: (item: InventoryItem) => void;
  onDelete: (item: InventoryItem) => void;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
        {query.trim()
          ? "No inventory piece matches that search."
          : kind === "mat"
            ? "No leftover mats are in stock."
            : "No fillets are in stock."}
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="divide-y lg:hidden">
        {items.map((item) => (
          <InventoryCard key={item.id} item={item} canEdit={canEdit} onEdit={onEdit} onUse={onUse} onDelete={onDelete} />
        ))}
      </div>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full text-left text-sm">
          <thead className="text-sm font-medium text-zinc-600">
            <tr>
              <th className="px-4 py-2 font-medium">Code</th>
              <th className="px-4 py-2 font-medium">Vendor</th>
              <th className="px-4 py-2 font-medium">{kind === "mat" ? "Size" : "Stock"}</th>
              {kind === "fillet" ? <th className="px-4 py-2 font-medium">Location</th> : null}
              <th className="px-4 py-2 font-medium">Availability</th>
              <th className="px-4 py-2 font-medium">Notes</th>
              {canEdit ? <th className="px-4 py-2 font-medium" /> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <InventoryRow key={item.id} item={item} canEdit={canEdit} onEdit={onEdit} onUse={onUse} onDelete={onDelete} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InventoryCard({
  item,
  canEdit,
  onEdit,
  onUse,
  onDelete,
}: {
  item: InventoryItem;
  canEdit: boolean;
  onEdit: (item: InventoryItem) => void;
  onUse: (item: InventoryItem) => void;
  onDelete: (item: InventoryItem) => void;
}) {
  const used = item.status === "used";
  return (
    <div className={`space-y-2 px-4 py-3 text-sm ${used ? "bg-zinc-50 text-zinc-500" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-medium ${used ? "line-through" : ""}`}>{item.code}</p>
          <p className={used ? "line-through" : "text-zinc-600"}>
            {item.vendor}
            {item.description ? ` · ${item.description}` : ""}
            {` · ${inventorySizeText(item)}`}
            {item.location ? ` · ${item.location}` : ""}
          </p>
          <Availability item={item} />
          {item.usedFor ? <p className="text-zinc-600">{item.usedFor}</p> : null}
          <NoteLines notes={item.notes} />
          {item.shareNote ? <p className="text-sm font-medium text-sky-900">{item.shareNote}</p> : null}
          {item.sbMatNote ? <p className="text-sm font-medium text-amber-900">{item.sbMatNote}</p> : null}
        </div>
      </div>
      <ItemActions item={item} canEdit={canEdit} onEdit={onEdit} onUse={onUse} onDelete={onDelete} />
    </div>
  );
}

function InventoryRow({
  item,
  canEdit,
  onEdit,
  onUse,
  onDelete,
}: {
  item: InventoryItem;
  canEdit: boolean;
  onEdit: (item: InventoryItem) => void;
  onUse: (item: InventoryItem) => void;
  onDelete: (item: InventoryItem) => void;
}) {
  const used = item.status === "used";
  return (
    <tr className={`border-t ${used ? "bg-zinc-50 text-zinc-500" : ""}`}>
      <td className={`px-4 py-3 font-medium ${used ? "line-through" : ""}`}>
        {item.code}
        {item.description ? <div className="text-sm font-normal text-zinc-600">{item.description}</div> : null}
      </td>
      <td className="px-4 py-3">{item.vendor}</td>
      <td className={`px-4 py-3 ${used ? "line-through" : ""}`}>{inventorySizeText(item)}</td>
      {item.kind === "fillet" ? <td className="px-4 py-3">{item.location || "—"}</td> : null}
      <td className="px-4 py-3">
        <Availability item={item} />
      </td>
      <td className="px-4 py-3 text-sm text-zinc-600">
        {item.usedFor ? <p>{item.usedFor}</p> : null}
        <NoteLines notes={item.notes} />
        {item.shareNote ? <p className="font-medium text-sky-900">{item.shareNote}</p> : null}
        {item.sbMatNote ? <p className="font-medium text-amber-900">{item.sbMatNote}</p> : null}
        {!item.usedFor && !item.notes && !item.shareNote && !item.sbMatNote ? "—" : null}
      </td>
      {canEdit ? (
        <td className="px-4 py-3 text-right">
          <ItemActions item={item} canEdit={canEdit} onEdit={onEdit} onUse={onUse} onDelete={onDelete} />
        </td>
      ) : null}
    </tr>
  );
}

function NoteLines({ notes }: { notes: string }) {
  const lines = inventoryNoteLines(notes);
  if (!lines.length) return null;
  return (
    <div className="mt-1 space-y-1">
      {lines.map((line) =>
        isReservationNoteLine(line) ? (
          <p
            key={line}
            className="inline-flex max-w-full rounded-md bg-amber-100 px-2 py-0.5 text-sm font-semibold text-amber-950"
          >
            {line}
          </p>
        ) : (
          <p key={line} className="text-sm text-zinc-600">
            {line}
          </p>
        ),
      )}
    </div>
  );
}

function Availability({ item }: { item: InventoryItem }) {
  if (item.availability === "discontinued") {
    return <p className="text-sm font-medium text-amber-800">Discontinued · stock only</p>;
  }
  return <p className="text-sm text-zinc-600">Available</p>;
}

function ItemActions({
  item,
  canEdit,
  onEdit,
  onUse,
  onDelete,
}: {
  item: InventoryItem;
  canEdit: boolean;
  onEdit: (item: InventoryItem) => void;
  onUse: (item: InventoryItem) => void;
  onDelete: (item: InventoryItem) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (!canEdit) return null;
  if (item.status === "used") {
    return (
      <div className="flex flex-nowrap justify-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          className="h-11 lg:h-9"
          onClick={() => {
            startTransition(async () => {
              const result = await restoreInventoryPiece(item.id);
              if (!result.ok) toast.error(result.error);
              else toast.success("Piece restored");
              router.refresh();
            });
          }}
        >
          Restore
        </Button>
        <Button size="sm" variant="outline" className="h-11 lg:h-9" onClick={() => onDelete(item)}>
          Delete
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-nowrap justify-end gap-2">
      <Button size="sm" variant="outline" className="h-11 lg:h-9" onClick={() => onEdit(item)}>
        Edit
      </Button>
      <Button size="sm" className="h-11 lg:h-9" onClick={() => onUse(item)}>
        Mark used
      </Button>
      <Button size="sm" variant="outline" className="h-11 lg:h-9" onClick={() => onDelete(item)}>
        Delete
      </Button>
    </div>
  );
}

function PieceDialog({
  draft,
  editing,
  onClose,
  onSave,
}: {
  draft: Draft | null;
  editing: boolean;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<boolean>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState<Draft | null>(null);
  const open = Boolean(draft);
  const value = form ?? draft ?? emptyDraft("mat");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setForm(null);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit piece" : "Add piece"}</DialogTitle>
          <DialogDescription>
            {value.kind === "mat" ? "One leftover mat piece, with its width and height." : "One fillet stock row, with sticks and location."}
          </DialogDescription>
        </DialogHeader>
        {draft ? (
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              startTransition(async () => {
                const ok = await onSave(value);
                if (ok) {
                  setForm(null);
                  onClose();
                  router.refresh();
                }
              });
            }}
          >
            <Field label="Code" value={value.code} onChange={(code) => setForm({ ...value, code })} required />
            <Field
              label="Vendor"
              value={value.vendor}
              onChange={(vendor) => setForm({ ...value, vendor })}
              list={value.kind === "mat" ? MAT_VENDORS : FILLET_VENDORS}
            />
            <Field label="Description" value={value.description} onChange={(description) => setForm({ ...value, description })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <Label>Availability</Label>
                <select
                  className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base"
                  value={value.availability}
                  onChange={(event) => setForm({ ...value, availability: event.target.value })}
                >
                  <option value="available">Available</option>
                  <option value="discontinued">Discontinued</option>
                </select>
              </label>
              {value.kind === "fillet" ? (
                <Field label="Location" value={value.location} onChange={(location) => setForm({ ...value, location })} placeholder="T1–T12" />
              ) : (
                <Field
                  label="Size"
                  value={value.sizeLabel}
                  onChange={(sizeLabel) => setForm({ ...value, sizeLabel })}
                  placeholder="32 x 16 5/8"
                  required
                />
              )}
            </div>
            {value.kind === "mat" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Width" value={value.width} onChange={(width) => setForm({ ...value, width })} />
                <Field label="Height" value={value.height} onChange={(height) => setForm({ ...value, height })} />
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Width" value={value.width} onChange={(width) => setForm({ ...value, width })} />
                  <Field label="Pieces" value={value.pieces} onChange={(pieces) => setForm({ ...value, pieces })} />
                  <Field label="Total footage" value={value.totalFootage} onChange={(totalFootage) => setForm({ ...value, totalFootage })} />
                </div>
                <Field
                  label="Stick lengths"
                  value={value.stickLengths}
                  onChange={(stickLengths) => setForm({ ...value, stickLengths })}
                />
              </>
            )}
            <label className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea value={value.notes} onChange={(event) => setForm({ ...value, notes: event.target.value })} />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function UseDialog({ item, onClose }: { item: InventoryItem | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [workOrder, setWorkOrder] = useState("");
  const [invoice, setInvoice] = useState("");
  const [note, setNote] = useState("");
  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(next) => {
        if (!next) {
          setWorkOrder("");
          setInvoice("");
          setNote("");
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark used</DialogTitle>
          <DialogDescription>
            {item ? `${item.code} will be struck through, like the old sheet note Used for W.O. / Inv.` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="Work order" value={workOrder} onChange={setWorkOrder} placeholder="Optional" />
          <Field label="Invoice" value={invoice} onChange={setInvoice} placeholder="Optional" />
          <label className="space-y-1.5">
            <Label>Note</Label>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional" />
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending || !item}
            onClick={() => {
              if (!item) return;
              startTransition(async () => {
                const result = await markInventoryPieceUsed(item.id, { workOrder, invoice, note });
                if (!result.ok) toast.error(result.error);
                else toast.success("Marked used");
                setWorkOrder("");
                setInvoice("");
                setNote("");
                onClose();
                router.refresh();
              });
            }}
          >
            Mark used
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ item, onClose }: { item: InventoryItem | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open={Boolean(item)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this piece?</DialogTitle>
          <DialogDescription>
            {item ? `${item.code}${item.sizeLabel ? ` · ${formatDimensionDisplay(item.sizeLabel)}` : ""} will be removed from inventory.` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || !item}
            onClick={() => {
              if (!item) return;
              startTransition(async () => {
                const result = await removeInventoryPiece(item.id);
                if (!result.ok) toast.error(result.error);
                else toast.success("Piece deleted");
                onClose();
                router.refresh();
              });
            }}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  required,
  list,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  list?: string[];
}) {
  const listId = list ? `${label}-options` : undefined;
  return (
    <label className="space-y-1.5">
      <Label>{label}</Label>
      <Input
        value={value}
        required={required}
        placeholder={placeholder}
        list={listId}
        onChange={(event) => onChange(event.target.value)}
        className="h-11"
      />
      {list ? (
        <datalist id={listId}>
          {list.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      ) : null}
    </label>
  );
}
