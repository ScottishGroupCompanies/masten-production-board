export const MANUAL_ORDER_KINDS = [
  { id: "frame", label: "Frame" },
  { id: "top_mat", label: "Mat" },
  { id: "fillet", label: "Fillet" },
  { id: "other", label: "Other" },
] as const;

export type ManualOrderKind = (typeof MANUAL_ORDER_KINDS)[number]["id"];
