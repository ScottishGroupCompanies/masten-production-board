"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, ExternalLink, MoreHorizontal, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  archiveCard,
  changeAssignee,
  changeCheck,
  changeField,
  changeLabel,
  changeMaterialStatus,
  createCheckItem,
  createMaterial,
  editMaterial,
  makeCover,
  moveCardTo,
  saveQualityExcluded,
  removeCardFile,
  removeMaterial,
  setMetalFrame,
  renameCardFile,
  saveCard,
  saveCardDates,
  saveSbMat,
  saveWorkingNotes,
} from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CUSTOM_FIELD_KIND, MATERIAL_KINDS, STOCK_STATUSES, kindLabel } from "@/data/board-schema";
import { committedShopDate } from "@/lib/card-dates";
import { tidyContact } from "@/lib/contact";
import { displayPhoneFields, unmatchedSavedPhone } from "@/lib/phones";
import { uploadBoardFile } from "@/lib/direct-upload-client";
import type { BoardData, CardDetail, MaterialView } from "@/lib/board-types";
import { boardCardHref, cardBackLink } from "@/lib/card-navigation";
import { formatAdded, formatShopDate, formatStamp, initials } from "@/lib/format";
import { formatDimensionDisplay } from "@/lib/dimension-display";
import { COMPLETED_LIST_NAME } from "@/lib/board-lists";
import { mayBeStackedFrame } from "@/lib/stacked-frame";
import { metalHereLabel } from "@/lib/metal-frame";
import { StackedFrameWarning } from "@/components/stacked-frame-warning";
import { isFrameKind } from "@/lib/metal-frame";
import { notifyCardCompleted } from "@/lib/completed-dance";

type Action = { ok: boolean; error?: string };

let dateSaves: Promise<void> = Promise.resolve();

function enqueueDateSave(work: () => Promise<void>) {
  dateSaves = dateSaves.then(work).catch(() => undefined);
}

const backControlClass =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-2.5 py-1.5 text-sm font-medium text-zinc-900 shadow-sm ring-1 ring-zinc-300 hover:bg-zinc-50";

export function CardBackButton({ onBack, label = "Back to board" }: { onBack?: () => void; label?: string }) {
  if (onBack) {
    return (
      <button type="button" onClick={onBack} className={backControlClass}>
        <ArrowLeft className="size-4" aria-hidden />
        {label}
      </button>
    );
  }
  const link = cardBackLink();
  return (
    <Link href={link.href} replace={link.replace} className={backControlClass}>
      <ArrowLeft className="size-4" aria-hidden />
      {label}
    </Link>
  );
}

export function CardDetailView({
  card,
  board,
  canEdit,
  onOpenCard,
  onBackToBoard,
  backLabel,
}: {
  card: CardDetail;
  board: BoardData;
  canEdit: boolean;
  onOpenCard?: (id: string) => void;
  onBackToBoard?: () => void;
  backLabel?: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [itemText, setItemText] = useState("");
  const [kind, setKind] = useState("top_mat");
  const [itemCode, setItemCode] = useState("");
  const [vendor, setVendor] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [uploading, setUploading] = useState<"pdf" | "photo" | null>(null);
  const [photoProgress, setPhotoProgress] = useState<{ done: number; total: number } | null>(null);
  const shownPhones = displayPhoneFields({
    phone: card.phone,
    cell: card.phoneCell,
    home: card.phoneHome,
    work: card.phoneWork,
    additional: card.additionalContact,
  });

  function act(work: () => Promise<Action>, message = "Saved") {
    startTransition(async () => {
      const result = await work();
      if (!result.ok) toast.error(result.error ?? "Could not save");
      else toast.success(message);
      router.refresh();
    });
  }

  const cover = card.attachments.find((file) => file.isCover && file.mimeType.startsWith("image/"));
  const pdfs = card.attachments.filter(isPdfAttachment);
  const photos = card.attachments.filter((file) => !isPdfAttachment(file));

  async function upload(kind: "pdf" | "photo", file: File | undefined) {
    if (!file || uploading) return;
    if (kind === "pdf" && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Choose a PDF file.");
      return;
    }
    setUploading(kind);
    try {
      const result = await uploadBoardFile(card.id, kind, {
        name: file.name,
        size: file.size,
        type: file.type,
        body: file,
      });
      if (!result.ok) toast.error(result.error ?? "Could not upload");
      else {
        toast.success(kind === "pdf" ? "PDF uploaded" : "Photo added");
        router.refresh();
      }
    } finally {
      setUploading(null);
    }
  }

  // Uploads the selected photos one after another through the same path as a single photo.
  async function uploadPhotos(files: File[]) {
    if (files.length === 0 || uploading) return;
    if (files.length === 1) {
      await upload("photo", files[0]);
      return;
    }
    setUploading("photo");
    setPhotoProgress({ done: 0, total: files.length });
    const failed: string[] = [];
    let added = 0;
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        setPhotoProgress({ done: index + 1, total: files.length });
        let error: string | null = null;
        try {
          const result = await uploadBoardFile(card.id, "photo", {
            name: file.name,
            size: file.size,
            type: file.type,
            body: file,
          });
          if (!result.ok) error = result.error ?? "Could not upload";
        } catch {
          error = "Could not upload";
        }
        if (error) failed.push(`${file.name} (${error})`);
        else added++;
      }
      if (failed.length === 0) toast.success(`${added} photos added`);
      else {
        if (added > 0) toast.success(`${added} of ${files.length} photos added`);
        toast.error(`Could not upload ${failed.length === 1 ? "this photo" : "these photos"}: ${failed.join(", ")}`, {
          duration: 10000,
        });
      }
      if (added > 0) router.refresh();
    } finally {
      setPhotoProgress(null);
      setUploading(null);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-[#f6f3ec] text-zinc-900">
      <div className={`relative flex items-center justify-center bg-[#e4e6e9] ${cover ? "h-72 sm:h-96" : "h-16"}`}>
        <div className="absolute top-3 left-3 z-10 flex max-w-[calc(100%-3.5rem)] items-center gap-2">
          <CardBackButton onBack={onBackToBoard} label={backLabel} />
          <label className="min-w-0">
            <span className="sr-only">{canEdit ? "Move to list" : "List"}</span>
            <select
              aria-label="List"
              disabled={!canEdit}
              value={card.listId}
              onChange={(event) => {
                if (!canEdit) return;
                const list = board.lists.find((item) => item.id === event.target.value);
                if (list && list.id !== card.listId) {
                  act(async () => {
                    const result = await moveCardTo(card.id, list.name);
                    if (result.ok && list.name === COMPLETED_LIST_NAME) notifyCardCompleted();
                    return result;
                  }, `Moved to ${list.name}`);
                }
              }}
              className="w-full min-w-0 max-w-[9.5rem] appearance-none rounded-md border border-zinc-300 bg-white px-3 py-1.5 pr-8 text-sm font-medium text-zinc-900 shadow-sm sm:max-w-[220px]"
            >
              {board.lists.map((list) => (
                <option key={list.id} value={list.id}>{list.name}</option>
              ))}
            </select>
          </label>
        </div>
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/attachments/${cover.id}`} alt="" className="h-full max-w-full object-contain" />
        ) : null}
      </div>

      <div className="mx-auto max-w-5xl space-y-8 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 text-xl leading-snug font-semibold break-words sm:text-2xl">{card.title}</h1>
          <div className="flex gap-2">
            {card.overdue ? <span className="rounded-full bg-red-700 px-2 py-1 text-xs font-semibold text-white">Overdue {formatShopDate(card.dueDate)}</span> : null}
          </div>
        </div>
        {mayBeStackedFrame(card.materials) ? <StackedFrameWarning /> : null}
        <PhoneSummary card={card} />
        {card.lifesaverNote ? <p className="text-xs text-zinc-500">{card.lifesaverNote}</p> : null}
        {card.listName === COMPLETED_LIST_NAME && (canEdit || card.wentThroughRedo || card.qualityExcluded) ? (
          <div className="rounded-xl border border-zinc-300 bg-white p-4 shadow-sm">
            {card.wentThroughRedo ? (
              <p className="text-sm text-zinc-700">This piece went through Re-do&apos;s, so it does not count toward the monthly goal.</p>
            ) : null}
            {canEdit ? (
              <Label className={`${card.wentThroughRedo ? "mt-2" : ""} flex min-h-11 items-center gap-2 text-sm font-normal`}>
                <Switch
                  checked={card.qualityExcluded}
                  onCheckedChange={(excluded) =>
                    act(() => saveQualityExcluded(card.id, excluded), excluded ? "Marked as doesn't count" : "Counted again")
                  }
                />
                Doesn&apos;t count (quality)
              </Label>
            ) : card.qualityExcluded ? (
              <p className="text-sm text-zinc-700">Doesn&apos;t count (quality)</p>
            ) : null}
          </div>
        ) : null}

        <section id="order-pdf" aria-labelledby="order-pdf-heading" className="rounded-xl border border-zinc-300 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="order-pdf-heading" className="text-lg font-semibold leading-snug">Order PDF</h2>
              <p className="text-sm text-zinc-600">
                {canEdit ? "Upload the Lifesaver work order. PDF files only." : "Open or download the work order PDF."}
              </p>
            </div>
            {canEdit ? (
              <UploadControl
                label={uploading === "pdf" ? "Uploading…" : "Upload PDF"}
                accept=".pdf,application/pdf"
                disabled={uploading !== null}
                tone="primary"
                onFile={(file) => upload("pdf", file)}
              />
            ) : null}
          </div>
          <ul className="mt-4 divide-y divide-zinc-200 rounded-lg border border-zinc-200">
            {pdfs.length === 0 ? <li className="px-3 py-4 text-sm text-zinc-600">No order PDF on this card yet.</li> : null}
            {pdfs.map((file) => (
              <AttachmentRow
                key={file.id}
                file={file}
                canEdit={canEdit}
                renaming={renameId === file.id}
                renameValue={renameValue}
                onRenameValue={setRenameValue}
                onStartRename={() => { setRenameId(file.id); setRenameValue(file.filename); }}
                onRename={() => { act(() => renameCardFile(card.id, file.id, renameValue), "Renamed"); setRenameId(null); }}
                onRemove={() => {
                  if (window.confirm(`Remove ${file.filename} from this card?`)) act(() => removeCardFile(card.id, file.id), "Removed");
                }}
              />
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-3 border-t border-zinc-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-base font-semibold text-zinc-800">Photos</h3>
            {canEdit ? (
              <UploadControl
                label={
                  uploading === "photo"
                    ? photoProgress
                      ? `Uploading ${photoProgress.done} of ${photoProgress.total}…`
                      : "Uploading…"
                    : "Add photo"
                }
                accept="image/*"
                multiple
                disabled={uploading !== null}
                tone="outline"
                onFile={(file) => upload("photo", file)}
                onFiles={(files) => uploadPhotos(files)}
              />
            ) : null}
          </div>
          {photos.length ? (
            <ul className="mt-3 divide-y divide-zinc-200 rounded-lg border border-zinc-200">
              {photos.map((file) => (
                <AttachmentRow
                  key={file.id}
                  file={file}
                  canEdit={canEdit}
                  renaming={renameId === file.id}
                  renameValue={renameValue}
                  onRenameValue={setRenameValue}
                  onStartRename={() => { setRenameId(file.id); setRenameValue(file.filename); }}
                  onRename={() => { act(() => renameCardFile(card.id, file.id, renameValue), "Renamed"); setRenameId(null); }}
                  onCover={file.mimeType.startsWith("image/") ? () => act(() => makeCover(card.id, file.id), "Cover updated") : undefined}
                  onRemove={() => {
                    if (window.confirm(`Remove ${file.filename} from this card?`)) act(() => removeCardFile(card.id, file.id), "Removed");
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">No photos. A photo can be the card cover.</p>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-base font-semibold text-zinc-700">Client</h2>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!canEdit) return;
              const form = event.currentTarget;
              const data = new FormData(form);
              const workOrder = String(data.get("workOrder") ?? "").trim();
              const dueDate = readShopDate(form, "due");
              const startDate = readShopDate(form, "start");
              act(() =>
                saveCard(card.id, {
                  customerName: String(data.get("customer") ?? ""),
                  phoneCell: String(data.get("phoneCell") ?? ""),
                  phoneHome: String(data.get("phoneHome") ?? ""),
                  phoneWork: String(data.get("phoneWork") ?? ""),
                  email: String(data.get("email") ?? ""),
                  workOrderNumber: workOrder || null,
                  invoiceNumber: String(data.get("invoice") ?? ""),
                  pieceIndex: Number(data.get("piece") || 1),
                  pieceCount: Number(data.get("of") || 1),
                  size: String(data.get("size") ?? ""),
                  ...(dueDate === undefined ? {} : { dueDate }),
                  ...(startDate === undefined ? {} : { startDate }),
                  sharedMats: String(data.get("sharedMats") ?? ""),
                  artDescription: String(data.get("artDescription") ?? ""),
                  artLocation: String(data.get("artLocation") ?? ""),
                  artCondition: String(data.get("artCondition") ?? ""),
                  connectedOrders: String(data.get("connectedOrders") ?? ""),
                  additionalContact: String(data.get("additionalContact") ?? ""),
                  customerRecordId: String(data.get("customerRecord") ?? "") || null,
                }),
              );
            }}
          >
            <fieldset disabled={!canEdit} className="grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
            <DarkField name="customer" label="Customer" defaultValue={card.customerName} required className="sm:col-span-2" />
            <div className="grid min-w-0 gap-3 sm:col-span-2 sm:grid-cols-3">
              <DarkField name="phoneCell" label="Cell" type="tel" autoComplete="tel" defaultValue={shownPhones.cell} />
              <DarkField name="phoneHome" label="Home" type="tel" autoComplete="tel" defaultValue={shownPhones.home} />
              <DarkField name="phoneWork" label="Work" type="tel" autoComplete="tel" defaultValue={shownPhones.work} />
            </div>
            {unmatchedSavedPhone(card.phone, shownPhones) ? (
              <p className="text-sm leading-relaxed text-zinc-600 sm:col-span-2">
                Saved phone {card.phone}. It stays on the card title. Put it in Cell, Home, or Work when you know which one it is.
              </p>
            ) : null}
            <DarkField name="email" label="Email" type="email" autoComplete="email" defaultValue={card.email} />
            <DarkField name="size" label="Dimensions" defaultValue={canEdit ? card.size : formatDimensionDisplay(card.size)} />
            <DarkField name="workOrder" label="W.O. #" defaultValue={card.workOrderNumber ?? ""} />
            <DarkField name="invoice" label="Invoice #" defaultValue={card.invoiceNumber ?? ""} />
            <DarkField name="piece" label="Piece" defaultValue={String(card.pieceIndex ?? 1)} />
            <DarkField name="of" label="of" defaultValue={String(card.pieceCount ?? 1)} />
            <OrderDateField
              key={`${card.id}:due`}
              cardId={card.id}
              name="due"
              label="Due date"
              savedValue={card.dueDate ?? ""}
              canEdit={canEdit}
              onCommit={(value) => saveCardDates(card.id, { dueDate: value })}
            />
            <OrderDateField
              key={`${card.id}:start`}
              cardId={card.id}
              name="start"
              label="Start date"
              savedValue={card.startDate ?? ""}
              canEdit={canEdit}
              onCommit={(value) => saveCardDates(card.id, { startDate: value })}
            />
            <DarkArea name="sharedMats" label="Shared Mats" defaultValue={card.sharedMats} />
            <SbMatToggle cardId={card.id} value={card.sbMat} canEdit={canEdit} />
            <DarkArea name="artDescription" label="Art Description" defaultValue={card.artDescription} />
            <DarkArea name="artLocation" label="Art Location" defaultValue={card.artLocation} />
            <DarkArea name="artCondition" label="Art Condition" defaultValue={card.artCondition} />
            <div className="space-y-2 sm:col-span-2">
              <h3 className="text-sm font-medium text-zinc-700">Connected orders</h3>
              {card.invoiceMates.length ? (
                <ul className="space-y-1 text-sm">
                  {card.invoiceMates.map((mate) => (
                    <li key={mate.id}>
                      <CardLink id={mate.id} onOpenCard={onOpenCard}>{mate.workOrderNumber ? `W.O. ${mate.workOrderNumber}` : mate.title}</CardLink>
                      <span className="text-zinc-500"> · {mate.listName}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-zinc-500">No other work orders share this invoice.</p>
              )}
            </div>
            <DarkArea name="connectedOrders" label="Connected order notes" defaultValue={card.connectedOrders} />
            <DarkArea name="additionalContact" label="Additional Contact Info" defaultValue={tidyContact(card.additionalContact, [card.phone, card.phoneCell, card.phoneHome, card.phoneWork], card.email).additional} />
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="customerRecord" className="text-zinc-700">Customer record</Label>
              <select id="customerRecord" name="customerRecord" defaultValue={card.customerRecordId ?? ""} className="h-10 w-full rounded-md border border-zinc-300 bg-white px-2 text-sm">
                <option value="">No linked customer card</option>
                {card.customerRecords.map((record) => (
                  <option key={record.id} value={record.id}>{record.name}</option>
                ))}
              </select>
              {card.customerRecordId ? (
                <CardLink id={card.customerRecordId} onOpenCard={onOpenCard}>
                  Open {card.customerRecordName} on the Master Customer List
                </CardLink>
              ) : null}
            </div>
            {canEdit ? (
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit">Save client info</Button>
                <Button type="button" variant="outline" className="border-zinc-300 bg-white text-zinc-900" onClick={() => act(() => archiveCard(card.id, !card.archived), card.archived ? "Restored" : "Archived")}>
                  {card.archived ? "Unarchive" : "Archive"}
                </Button>
              </div>
            ) : null}
            </fieldset>
          </form>
        </section>

        <section id="materials">
          <h2 className="mb-3 text-lg font-semibold leading-snug">Materials</h2>
          <fieldset disabled={!canEdit} className="min-w-0">
          <div className="mb-4 grid gap-4 sm:grid-cols-2">
            {card.fields.filter((field) => CUSTOM_FIELD_KIND[field.name] === "art" || CUSTOM_FIELD_KIND[field.name] === "quantity").map((field) => (
              <FieldControl key={field.id} field={field} onChange={(value) => act(() => changeField(card.id, field.id, value))} />
            ))}
          </div>
          <div className="space-y-2">
            {card.materials.map((line) => (
              <MaterialRow
                key={line.id}
                line={line}
                onChange={(status) => act(() => changeMaterialStatus(line.id, status, card.id))}
                onEdit={(input) => act(() => editMaterial(card.id, line.id, input))}
                onMetal={canEdit && isFrameKind(line.kind) ? (metal) => act(() => setMetalFrame(card.id, line.id, metal), metal ? "Marked metal" : "Marked not metal") : undefined}
                onRemove={canEdit ? () => act(() => removeMaterial(card.id, line.id), "Removed") : undefined}
              />
            ))}
          </div>
          {canEdit ? (
          <form
            className="mt-3 grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
            onSubmit={(event) => {
              event.preventDefault();
              if (!itemCode.trim()) return;
              act(() => createMaterial(card.id, { kind, itemCode, vendor }), "Material added");
              setItemCode("");
              setVendor("");
            }}
          >
            <select aria-label="Material kind" value={kind} onChange={(event) => setKind(event.target.value)} className="h-10 rounded-md border border-zinc-300 bg-white px-2 text-sm">
              {MATERIAL_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <Input value={itemCode} onChange={(event) => setItemCode(event.target.value)} placeholder="Item code" className="h-10 border-zinc-300 bg-white" />
            <Input value={vendor} onChange={(event) => setVendor(event.target.value)} placeholder="Vendor" className="h-10 border-zinc-300 bg-white" />
            <Button type="submit">Add</Button>
          </form>
          ) : null}
          </fieldset>
        </section>

        <section>
          <h2 className="mb-3 text-lg font-semibold leading-snug">Labels and people</h2>
          <fieldset disabled={!canEdit} className="min-w-0">
          <LabelPicker
            labels={board.labels}
            selected={card.labels}
            onToggle={(labelId, on) => act(() => changeLabel(card.id, labelId), on ? "Label removed" : "Label added")}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            {canEdit ? (
              board.users.map((user) => {
                const on = card.assignees.some((person) => person.id === user.id);
                return (
                  <Button key={user.id} type="button" variant={on ? "default" : "outline"} className={on ? "" : "border-zinc-300 bg-white text-zinc-900"} onClick={() => act(() => changeAssignee(card.id, user.id))}>
                    {initials(user.name)} {user.name}
                  </Button>
                );
              })
            ) : (
              <p className="text-sm text-zinc-600">
                {card.assignees.length ? card.assignees.map((person) => person.name).join(", ") : "No one assigned."}
              </p>
            )}
          </div>
          </fieldset>
        </section>

        {card.checklists.map((list) => (
          <section key={list.id}>
            <h2 className="mb-3 text-lg font-semibold leading-snug">{list.title}</h2>
            <fieldset disabled={!canEdit} className="min-w-0">
            <ul className="space-y-2">
              {list.items.map((item) => (
                <li key={item.id} className="flex items-start gap-2">
                  <Checkbox checked={item.checked} onCheckedChange={(checked) => act(() => changeCheck(card.id, item.id, Boolean(checked)))} />
                  <span className={item.checked ? "text-zinc-500 line-through" : ""}>{item.text}</span>
                </li>
              ))}
            </ul>
            {canEdit ? (
              <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); act(() => createCheckItem(card.id, itemText)); setItemText(""); }}>
                <Input value={itemText} onChange={(event) => setItemText(event.target.value)} placeholder="Add a step" className="h-10 border-zinc-300 bg-white" />
                <Button type="submit" variant="outline" className="border-zinc-300 bg-white text-zinc-900">Add</Button>
              </form>
            ) : null}
            </fieldset>
          </section>
        ))}

        <section>
          <h2 className="mb-3 text-lg font-semibold leading-snug">Notes</h2>
          <WorkingNotes cardId={card.id} value={card.workingNotes} locked={!canEdit} />
          <ul className="mt-4 space-y-3">
            {card.notes.length === 0 ? <li className="text-sm text-zinc-500">No notes yet.</li> : null}
            {card.notes.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                <p className="text-sm leading-snug text-zinc-600">{entry.authorName} · {formatStamp(entry.createdAt)}</p>
                <p className="mt-1 text-sm whitespace-pre-wrap">{entry.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="mb-3 text-lg font-semibold leading-snug">Activity</h2>
          <ul className="space-y-2 text-sm">
            {card.activity.map((event) => (
              <li key={event.id}>
                <span className="text-zinc-500">{formatStamp(event.createdAt)}</span>
                <span> — {event.summary}</span>
              </li>
            ))}
          </ul>
        </section>

        {card.siblings.length ? (
          <section>
            <h2 className="mb-2 text-lg font-semibold leading-snug">Other pieces</h2>
            <ul className="space-y-1 text-sm">
              {card.siblings.map((sibling) => (
                <li key={sibling.id}><CardLink id={sibling.id} onOpenCard={onOpenCard}>{sibling.title}</CardLink> · {sibling.listName}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

type AttachmentFile = CardDetail["attachments"][number];

function isPdfAttachment(file: AttachmentFile) {
  return file.mimeType === "application/pdf" || file.filename.toLowerCase().endsWith(".pdf");
}

function UploadControl({
  label,
  accept,
  disabled,
  tone,
  multiple = false,
  onFile,
  onFiles,
}: {
  label: string;
  accept: string;
  disabled: boolean;
  tone: "primary" | "outline";
  multiple?: boolean;
  onFile: (file: File) => void;
  onFiles?: (files: File[]) => void;
}) {
  const primary = tone === "primary";
  return (
    <label
      className={`inline-flex h-11 min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium sm:w-auto ${
        disabled ? "pointer-events-none opacity-50" : ""
      } ${primary ? "bg-primary text-primary-foreground" : "border border-zinc-300 bg-white text-zinc-900"}`}
    >
      <Upload className="size-4" aria-hidden />
      {label}
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          const input = event.currentTarget;
          const files = Array.from(input.files ?? []);
          input.value = "";
          if (multiple && onFiles) {
            if (files.length) onFiles(files);
            return;
          }
          const file = files[0];
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

function AttachmentRow({
  file,
  canEdit,
  renaming,
  renameValue,
  onRenameValue,
  onStartRename,
  onRename,
  onCover,
  onRemove,
}: {
  file: AttachmentFile;
  canEdit: boolean;
  renaming: boolean;
  renameValue: string;
  onRenameValue: (value: string) => void;
  onStartRename: () => void;
  onRename: () => void;
  onCover?: () => void;
  onRemove: () => void;
}) {
  const src = `/api/attachments/${file.id}`;
  const image = file.mimeType.startsWith("image/");
  const action = "inline-flex h-11 min-h-11 min-w-[7.5rem] flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900 hover:bg-zinc-50 sm:flex-none";
  return (
    <li className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="size-12 shrink-0 rounded object-cover" />
        ) : (
          <span className="grid size-12 shrink-0 place-items-center rounded border border-zinc-200 bg-zinc-100 text-xs font-semibold text-zinc-800">PDF</span>
        )}
        <div className="min-w-0 flex-1">
          {renaming ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                onRename();
              }}
            >
              <Input value={renameValue} onChange={(event) => onRenameValue(event.target.value)} className="h-11 border-zinc-300 bg-white" aria-label="New file name" />
              <Button type="submit" className="h-11 min-h-11 px-3">Save</Button>
            </form>
          ) : (
            <p className="truncate font-medium">{file.filename}</p>
          )}
          <p className="text-sm leading-snug text-zinc-600">
            Added {formatAdded(file.createdAt)}
            {file.isCover ? " · Cover" : ""}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:shrink-0">
        <a href={src} target="_blank" rel="noreferrer" aria-label={`Open ${file.filename}`} className={action}>
          <ExternalLink className="size-4" aria-hidden />
          Open
        </a>
        <a href={`${src}?download=1`} download={file.filename} aria-label={`Download ${file.filename}`} className={action}>
          <Download className="size-4" aria-hidden />
          Download
        </a>
        {canEdit ? (
          <button type="button" aria-label={`Remove ${file.filename}`} className={`${action} text-red-800`} onClick={onRemove}>
            Remove
          </button>
        ) : null}
        {canEdit ? (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`More actions for ${file.filename}`} className="inline-flex h-11 min-h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50">
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onCover ? <DropdownMenuItem onClick={onCover}>Make cover</DropdownMenuItem> : null}
            <DropdownMenuItem onClick={onStartRename}>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        ) : null}
      </div>
    </li>
  );
}

function toneClass(value: string) {
  const text = value.toLowerCase();
  if (!value) return "border-zinc-300 bg-white text-zinc-500";
  if (text.includes("b.o") || text.includes("backorder") || text.includes("back ordered")) return "border-red-300 bg-red-100 font-medium text-red-900";
  if (
    text.startsWith("here") ||
    ["joined", "stretched", "typeset done", "done", "cut & join", "in-stock chop & join"].includes(text)
  ) {
    return "border-emerald-300 bg-emerald-100 font-medium text-emerald-950";
  }
  if (text.includes("on order") || text.includes("spreadsheet") || text.includes("order placed") || text === "ordered" || text.includes("order after")) {
    return "border-amber-300 bg-amber-100 font-medium text-amber-950";
  }
  return "border-zinc-300 bg-zinc-50 text-zinc-900";
}

function readShopDate(form: HTMLFormElement, name: string): string | null | undefined {
  const element = form.elements.namedItem(name);
  if (!(element instanceof HTMLInputElement)) return undefined;
  return committedShopDate(element.value, element.validity.badInput);
}

function OrderDateField({
  cardId,
  name,
  label,
  savedValue,
  canEdit,
  onCommit,
}: {
  cardId: string;
  name: string;
  label: string;
  savedValue: string;
  canEdit: boolean;
  onCommit: (value: string | null) => Promise<Action>;
}) {
  const router = useRouter();
  const saved = useRef(savedValue);
  const pending = useRef<string | null>(null);

  function commit(input: HTMLInputElement) {
    if (!canEdit) return;
    const next = committedShopDate(input.value, input.validity.badInput);
    if (next === undefined) return;
    const target = next ?? "";
    if (target === saved.current || target === pending.current) return;
    pending.current = target;
    enqueueDateSave(async () => {
      if (pending.current !== target) return;
      try {
        const result = await onCommit(next);
        if (pending.current !== target) return;
        pending.current = null;
        if (!result.ok) {
          toast.error(result.error ?? "Could not save the date");
          return;
        }
        saved.current = target;
        toast.success(next ? `${label} saved` : `${label} cleared`);
        router.refresh();
      } catch {
        if (pending.current === target) pending.current = null;
        toast.error("Could not save the date");
      }
    });
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${cardId}-${name}`} className="text-zinc-700">{label}</Label>
            <Input
        id={`${cardId}-${name}`}
        name={name}
        type="date"
        defaultValue={savedValue}
        className="h-10 w-full min-w-0 max-w-full border-zinc-300 bg-white text-zinc-900"
        onChange={(event) => {
          // A finished YYYY-MM-DD saves here. An incomplete value is ignored,
          // so arrow keys do not write a partial date.
          if (event.currentTarget instanceof HTMLInputElement) commit(event.currentTarget);
        }}
        onBlur={(event) => {
          if (event.currentTarget instanceof HTMLInputElement) commit(event.currentTarget);
        }}
      />
    </div>
  );
}

function DarkField({ name, label, defaultValue, required, type = "text", autoComplete, className }: { name: string; label: string; defaultValue: string; required?: boolean; type?: string; autoComplete?: string; className?: string }) {
  return (
    <div className={`min-w-0 space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={name} className="text-zinc-700">{label}</Label>
      <Input id={name} name={name} type={type} autoComplete={autoComplete} defaultValue={defaultValue} required={required} className="h-11 min-h-11 w-full min-w-0 max-w-full border-zinc-300 bg-white text-base text-zinc-900" />
    </div>
  );
}

function PhoneSummary({ card }: { card: CardDetail }) {
  const shown = displayPhoneFields({
    phone: card.phone,
    cell: card.phoneCell,
    home: card.phoneHome,
    work: card.phoneWork,
    additional: card.additionalContact,
  });
  const saved = unmatchedSavedPhone(card.phone, shown);
  const numbers = [
    shown.cell ? { label: "Cell", number: shown.cell } : null,
    shown.home ? { label: "Home", number: shown.home } : null,
    shown.work ? { label: "Work", number: shown.work } : null,
    saved ? { label: "Phone", number: saved } : null,
  ].filter((item): item is { label: string; number: string } => Boolean(item));
  if (!numbers.length && !card.email) return null;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm leading-relaxed text-zinc-600">
      {numbers.map((item) => (
        <a key={item.label} className="underline" href={`tel:${item.number}`}>
          {item.label} {item.number}
        </a>
      ))}
      {card.email ? (
        <a className="text-sky-800 underline" href={`mailto:${card.email}`}>{card.email}</a>
      ) : null}
    </p>
  );
}

function DarkArea({ name, label, defaultValue }: { name: string; label: string; defaultValue: string }) {
  return (
    <div className="space-y-1.5 sm:col-span-2">
      <Label htmlFor={name} className="text-zinc-700">{label}</Label>
      <Textarea id={name} name={name} defaultValue={defaultValue} className="border-zinc-300 bg-white text-zinc-900" />
    </div>
  );
}

function MaterialRow({
  line,
  onChange,
  onEdit,
  onMetal,
  onRemove,
}: {
  line: MaterialView;
  onChange: (status: string) => void;
  onEdit: (input: { itemCode: string; vendor: string; kind: string }) => void;
  onMetal?: (metal: boolean) => void;
  onRemove?: () => void;
}) {
  const metalLabel = metalHereLabel(line.stockStatus, line.metal);
  return (
    <div className="grid min-w-0 gap-2 rounded-lg border border-zinc-200 p-2 sm:grid-cols-2">
      <select aria-label="Kind" defaultValue={line.kind} className="h-10 rounded-md border border-zinc-300 bg-white px-2 text-sm" onChange={(event) => onEdit({ kind: event.target.value, itemCode: line.itemCode, vendor: line.vendor })}>
        {MATERIAL_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <Input aria-label="Item code" defaultValue={line.itemCode} className="h-10 border-zinc-300 bg-white" onBlur={(event) => { if (event.target.value !== line.itemCode) onEdit({ kind: line.kind, itemCode: event.target.value, vendor: line.vendor }); }} />
      <Input aria-label="Vendor" defaultValue={line.vendor} placeholder="Vendor" className="h-10 border-zinc-300 bg-white" onBlur={(event) => { if (event.target.value !== line.vendor) onEdit({ kind: line.kind, itemCode: line.itemCode, vendor: event.target.value }); }} />
      {line.description ? <p className="text-sm text-zinc-600 sm:col-span-2">{line.description}</p> : null}
      <select aria-label={`${kindLabel(line.kind)} status`} value={line.stockStatus} onChange={(event) => onChange(event.target.value)} className="h-10 rounded-md border border-zinc-300 bg-white px-2 text-sm sm:col-span-2">
        <StatusOptions />
      </select>
      {metalLabel ? <p className="text-sm font-medium text-emerald-800 sm:col-span-2">{metalLabel}</p> : null}
      {onMetal ? (
        <label className="flex items-center gap-2 text-sm text-zinc-800 sm:col-span-2">
          <Switch checked={line.metal} onCheckedChange={(checked) => onMetal(Boolean(checked))} aria-label="Metal frame" />
          Metal frame
        </label>
      ) : line.metal && isFrameKind(line.kind) ? (
        <p className="text-sm text-zinc-600 sm:col-span-2">Metal frame</p>
      ) : null}
      {onRemove ? (
        <Button type="button" variant="ghost" className="text-zinc-800 sm:col-span-2 sm:justify-self-start" onClick={onRemove}>Remove</Button>
      ) : null}
    </div>
  );
}

function StatusOptions() {
  const groups = [
    ["stock", "Stock"],
    ["ordering", "Ordering"],
    ["shop", "In the shop"],
  ] as const;
  return (
    <>
      {groups.map(([id, label]) => (
        <optgroup key={id} label={label}>
          {STOCK_STATUSES.filter((status) => status.group === id).map((status) => (
            <option key={status.id} value={status.id}>{status.label}</option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

function FieldControl({ field, onChange }: { field: CardDetail["fields"][number]; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-zinc-700">{field.name}</Label>
      {field.options.length === 0 ? (
        <Input
          type="number"
          min={0}
          defaultValue={field.value}
          aria-label={field.name}
          className="h-10 border-zinc-300 bg-white text-zinc-900"
          onBlur={(event) => {
            if (event.target.value !== field.value) onChange(event.target.value);
          }}
        />
      ) : (
        <select aria-label={field.name} value={field.value} onChange={(event) => onChange(event.target.value)} className={`h-10 w-full rounded-md border px-2 text-sm ${toneClass(field.value)}`}>
          <option value="">Select...</option>
          {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      )}
    </div>
  );
}

function CardLink({ id, onOpenCard, children }: { id: string; onOpenCard?: (id: string) => void; children: React.ReactNode }) {
  if (onOpenCard) {
    return (
      <button type="button" className="text-left text-sm text-sky-800 underline" onClick={() => onOpenCard(id)}>
        {children}
      </button>
    );
  }
  return (
    <Link href={boardCardHref(id)} replace className="text-sm text-sky-800 underline">
      {children}
    </Link>
  );
}

function LabelPicker({
  labels,
  selected,
  onToggle,
}: {
  labels: BoardData["labels"];
  selected: BoardData["labels"];
  onToggle: (id: string, on: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const selectedIds = new Set(selected.map((label) => label.id));
  const needle = query.trim().toLowerCase();
  const matches = needle ? labels.filter((label) => !selectedIds.has(label.id) && label.name.toLowerCase().includes(needle)) : [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {selected.map((label) => (
          <button key={label.id} type="button" onClick={() => onToggle(label.id, true)} className="rounded-full border px-2.5 py-1 text-sm leading-snug" style={{ borderColor: label.color, background: `${label.color}55` }}>
            {label.name}
          </button>
        ))}
        {selected.length === 0 ? <p className="text-sm text-zinc-500">No labels yet.</p> : null}
      </div>
      <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search labels" aria-label="Search labels" className="h-10 border-zinc-300 bg-white" />
      {needle ? (
        <div className="flex flex-wrap gap-1.5">
          {matches.length === 0 ? <p className="text-sm text-zinc-500">No label matches.</p> : null}
          {matches.map((label) => (
            <button key={label.id} type="button" onClick={() => { onToggle(label.id, false); setQuery(""); }} className="rounded-full border px-2.5 py-1 text-sm leading-snug" style={{ borderColor: label.color }}>
              {label.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function WorkingNotes({ cardId, value, locked = false }: { cardId: string; value: string; locked?: boolean }) {
  const [text, setText] = useState(value);
  const [state, setState] = useState<"saved" | "saving">("saved");
  const saved = useRef(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current && value !== saved.current) {
      saved.current = value;
      setText(value);
    }
  }, [value]);
  useEffect(() => {
    if (locked || text === saved.current) return;
    dirty.current = true;
    setState("saving");
    const handle = window.setTimeout(() => {
      void saveWorkingNotes(cardId, text).then((result) => {
        if (result.ok) {
          saved.current = text;
          dirty.current = false;
          setState("saved");
        }
      });
    }, 700);
    return () => window.clearTimeout(handle);
  }, [text, cardId, locked]);
  return (
    <div className="space-y-1">
      <Textarea
        value={locked ? value : text}
        readOnly={locked}
        onChange={(event) => {
          if (!locked) setText(event.target.value);
        }}
        placeholder={locked ? "No notes" : "What should the next person know?"}
        aria-label="Notes"
        className="border-zinc-300 bg-white"
      />
      {locked ? null : <p className="text-xs text-zinc-500">{state === "saving" ? "Saving…" : "Saved"}</p>}
    </div>
  );
}

function SbMatToggle({ cardId, value, canEdit }: { cardId: string; value: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="flex items-center gap-2 text-sm sm:col-span-2">
      <input
        type="checkbox"
        checked={value}
        disabled={!canEdit || pending}
        onChange={(event) => {
          const next = event.target.checked;
          startTransition(async () => {
            const result = await saveSbMat(cardId, next);
            if (!result.ok) toast.error(result.error);
            else router.refresh();
          });
        }}
      />
      SB Mat charge on this order
    </label>
  );
}
