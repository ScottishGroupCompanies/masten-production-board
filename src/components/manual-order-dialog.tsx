"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { addManualOrder } from "@/app/actions";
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
import { Textarea } from "@/components/ui/textarea";
import { MANUAL_ORDER_KINDS } from "@/lib/manual-orders-model";

const empty = {
  kind: "top_mat",
  itemCode: "",
  vendor: "",
  sizeText: "",
  quantity: "",
  workOrderNumber: "",
  note: "",
};

export function ManualOrderDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState(empty);
  const [pending, startTransition] = useTransition();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setForm(empty);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add material</DialogTitle>
          <DialogDescription>
            Adds a line to To Order that is not already on a work order, such as a mis-cut reorder.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await addManualOrder(form);
              if (!result.ok) {
                toast.error(result.error);
                return;
              }
              toast.success("Added to To Order");
              setForm(empty);
              onClose();
              router.refresh();
            });
          }}
        >
          <label className="space-y-1.5">
            <Label htmlFor="manual-kind">Kind</Label>
            <select
              id="manual-kind"
              className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base"
              value={form.kind}
              onChange={(event) => setForm({ ...form, kind: event.target.value })}
            >
              {MANUAL_ORDER_KINDS.map((kind) => (
                <option key={kind.id} value={kind.id}>
                  {kind.label}
                </option>
              ))}
            </select>
          </label>
          <Field id="manual-code" label="Code" value={form.itemCode} onChange={(itemCode) => setForm({ ...form, itemCode })} required />
          <Field id="manual-vendor" label="Vendor" value={form.vendor} onChange={(vendor) => setForm({ ...form, vendor })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="manual-size" label="Size or length" value={form.sizeText} onChange={(sizeText) => setForm({ ...form, sizeText })} />
            <Field id="manual-qty" label="Qty" value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} />
          </div>
          <Field
            id="manual-wo"
            label="Work order"
            value={form.workOrderNumber}
            onChange={(workOrderNumber) => setForm({ ...form, workOrderNumber })}
          />
          <label className="space-y-1.5">
            <Label htmlFor="manual-note">Note or reason</Label>
            <Textarea
              id="manual-note"
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              placeholder="Mis-cut reorder"
            />
          </label>
          <DialogFooter>
            <Button type="submit" disabled={pending} className="h-11">
              Add to To Order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  required,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <label className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} required={required} onChange={(event) => onChange(event.target.value)} className="h-11" />
    </label>
  );
}
