"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { addManualOrder, lookupManualOrderCustomer } from "@/app/actions";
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
  customerName: "",
  workOrderNumber: "",
  note: "",
};

export function ManualOrderDialog({
  open,
  onClose,
  vendors,
}: {
  open: boolean;
  onClose: () => void;
  vendors: string[];
}) {
  const router = useRouter();
  const [form, setForm] = useState(empty);
  const [customerTouched, setCustomerTouched] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    const workOrder = form.workOrderNumber.trim();
    if (!workOrder || customerTouched) return;
    const handle = window.setTimeout(() => {
      void lookupManualOrderCustomer(workOrder).then((result) => {
        if (!result.ok || !result.customerName) return;
        setForm((current) => (current.workOrderNumber.trim() === workOrder ? { ...current, customerName: result.customerName ?? "" } : current));
      });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [open, form.workOrderNumber, customerTouched]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setForm(empty);
          setCustomerTouched(false);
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
              setCustomerTouched(false);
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
          <label className="space-y-1.5">
            <Label htmlFor="manual-vendor">Vendor</Label>
            <Input
              id="manual-vendor"
              list="manual-vendor-options"
              value={form.vendor}
              onChange={(event) => setForm({ ...form, vendor: event.target.value })}
              className="h-11"
            />
            <datalist id="manual-vendor-options">
              {vendors.map((vendor) => (
                <option key={vendor} value={vendor} />
              ))}
            </datalist>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="manual-size" label="Size or length" value={form.sizeText} onChange={(sizeText) => setForm({ ...form, sizeText })} />
            <Field id="manual-qty" label="Qty" value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} />
          </div>
          <Field
            id="manual-customer"
            label="Customer name"
            value={form.customerName}
            onChange={(customerName) => {
              setCustomerTouched(true);
              setForm({ ...form, customerName });
            }}
          />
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
