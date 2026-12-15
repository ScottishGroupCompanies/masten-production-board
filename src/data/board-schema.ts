/**
 * Live Masten board export: shop lists, 50 labels, 15 custom fields.
 * Source file: src/data/live-board.json
 * Stock status on material lines is separate from the old Trello dropdowns.
 * Six unused lists are not in this file. A startup step deletes them if a
 * database still has them: Measure Stacked Frame, Past Due - PRIORITY,
 * Reed Projects, New List, Text Messages, Estimates/Quotes.
 * On Order Sheet, Verify Mat Before Ordering, and On Spreadsheet are not
 * columns here either. Setup removes those three only when they have no cards.
 */

import liveBoard from "./live-board.json";

export type ListKind = "utility" | "production" | "done";

/**
 * Not shop work. Kind `utility`. Text Messages and Estimates/Quotes are retired
 * names kept here so an old database still classifies them the same way.
 */
export const UTILITY_LIST_NAMES = [
  "Text Messages",
  "Estimates/Quotes",
  "Master Customer List",
  "Sales Leads",
  "Templates",
] as const;

/**
 * Finished work. Kind `done`. The card's archived flag is separate: a card can
 * be archived while it still sits in a production list.
 */
export const DONE_LIST_NAMES = ["Completed 🎊", "Ready to be Archived"] as const;

const UTILITY_LISTS = new Set<string>(UTILITY_LIST_NAMES);
const DONE_LISTS = new Set<string>(DONE_LIST_NAMES);

export const LISTS: { name: string; kind: ListKind }[] = liveBoard.lists.map((name) => ({
  name,
  kind: DONE_LISTS.has(name) ? "done" : UTILITY_LISTS.has(name) ? "utility" : "production",
}));

/** Column where verified orders land. This is the name stored on the list. */
export const VERIFIED_ORDERS = "Verified Orders";
/** Older name for that column, still used by Trello and earlier intake calls. */
export const NEW_WORK_ORDERS_ALIAS = "New Work Orders";
/** Intake column. The value is the stored name, Verified Orders. */
export const NEW_WORK_ORDERS = VERIFIED_ORDERS;
/** Shop column for jobs whose materials are all on order or in house. */
export const ORDER_PLACED = "Order(s) Placed";

export const MATERIAL_KINDS = [
  { id: "frame", label: "Frame / moulding", checkByDefault: true },
  { id: "top_mat", label: "Top mat", checkByDefault: false },
  { id: "second_mat", label: "2nd mat", checkByDefault: false },
  { id: "third_mat", label: "3rd mat", checkByDefault: false },
  { id: "inner_stacked_frame", label: "Inner stacked frame", checkByDefault: false },
  { id: "second_stacked_frame", label: "2nd stacked frame", checkByDefault: false },
  { id: "third_stacked_frame", label: "3rd stacked frame", checkByDefault: false },
  { id: "fillet", label: "Fillet", checkByDefault: false },
  { id: "glazing", label: "Glazing", checkByDefault: true },
  { id: "backing", label: "Backing / mounting", checkByDefault: false },
  { id: "stretcher", label: "Stretcher", checkByDefault: false },
  { id: "fabric", label: "Fabric", checkByDefault: false },
  { id: "engraving", label: "Engraving / typeset", checkByDefault: false },
  { id: "other", label: "Other", checkByDefault: false },
] as const;

export type MaterialKind = (typeof MATERIAL_KINDS)[number]["id"];

/**
 * One status list for each material. Inventory words and the old Shop Status
 * dropdowns are the same field. Synonyms share an id; see STATUS_ALIASES.
 *
 * bucket:
 * - to_order: still needs to be purchased (To order page)
 * - on_order: already purchased or backordered (Order Placed page)
 * - in_house: on hand, or supplied by the customer
 * - pending: nobody has decided yet
 * - discontinued: cannot be ordered
 */
export const STOCK_STATUSES = [
  { id: "in_stock", label: "In Stock", short: "In Stock", group: "stock", bucket: "in_house", rank: 5 },
  { id: "not_in_stock", label: "To Order", short: "To Order", group: "stock", bucket: "to_order", rank: 0 },
  { id: "needs_human_check", label: "Pending", short: "Pending", group: "stock", bucket: "pending", rank: 3 },
  { id: "ordered", label: "Order Placed", short: "Order Placed", group: "stock", bucket: "on_order", rank: 2 },
  { id: "here", label: "Here", short: "Here", group: "stock", bucket: "in_house", rank: 5 },
  { id: "discontinued_attention", label: "Discontinued – not in stock, needs attention", short: "Discontinued", group: "stock", bucket: "discontinued", rank: 1 },
  { id: "on_order_sheet", label: "On Order Sheet", short: "On Order Sheet", group: "ordering", bucket: "to_order", rank: 0 },
  { id: "on_spreadsheet", label: "On Spreadsheet", short: "On Spreadsheet", group: "ordering", bucket: "to_order", rank: 0 },
  { id: "order_after_stretch", label: "Order After Stretch", short: "After Stretch", group: "ordering", bucket: "to_order", rank: 0 },
  { id: "mill_moulding", label: "Mill Moulding", short: "Mill", group: "ordering", bucket: "to_order", rank: 0 },
  { id: "backorder", label: "Backorder", short: "Backorder", group: "ordering", bucket: "on_order", rank: 2 },
  { id: "here_joined", label: "Here & Joined", short: "Here & Joined", group: "shop", bucket: "in_house", rank: 4 },
  { id: "here_customer", label: "Here (Customer)", short: "Here (Customer)", group: "shop", bucket: "in_house", rank: 5 },
  { id: "here_metal", label: "Here (Metal Frame)", short: "Here (Metal)", group: "shop", bucket: "in_house", rank: 5 },
  { id: "here_needs_join", label: "Here Needs Join", short: "Needs Join", group: "shop", bucket: "in_house", rank: 4 },
  { id: "here_cut_join", label: "Here Cut & Join", short: "Cut & Join", group: "shop", bucket: "in_house", rank: 4 },
  { id: "in_stock_chop_join", label: "In-Stock Chop & Join", short: "Chop & Join", group: "shop", bucket: "in_house", rank: 4 },
  { id: "readymade", label: "Readymade", short: "Readymade", group: "shop", bucket: "in_house", rank: 5 },
  { id: "customer", label: "Customer", short: "Customer", group: "shop", bucket: "in_house", rank: 5 },
  { id: "shared", label: "Shared", short: "Shared", group: "shop", bucket: "in_house", rank: 5 },
  { id: "cut_join", label: "Cut & Join", short: "Cut & Join", group: "shop", bucket: "in_house", rank: 4 },
  { id: "joined", label: "Joined", short: "Joined", group: "shop", bucket: "in_house", rank: 5 },
  { id: "stretched", label: "Stretched", short: "Stretched", group: "shop", bucket: "in_house", rank: 5 },
  { id: "done", label: "Done", short: "Done", group: "shop", bucket: "in_house", rank: 5 },
  { id: "reserved", label: "Reserved", short: "Reserved", group: "shop", bucket: "in_house", rank: 4 },
  { id: "disc_here_join", label: "DISC Here & Needs Joined", short: "DISC Join", group: "shop", bucket: "in_house", rank: 4 },
  { id: "disc_in_stock_cut", label: "DISC In-Stock Cut & Join", short: "DISC Cut", group: "shop", bucket: "in_house", rank: 4 },
] as const;

export type StatusBucket = (typeof STOCK_STATUSES)[number]["bucket"];

export function statusBucket(status: string): StatusBucket | null {
  return STOCK_STATUSES.find((item) => item.id === status)?.bucket ?? null;
}

export function statusRank(status: string): number {
  return STOCK_STATUSES.find((item) => item.id === status)?.rank ?? 3;
}

/** Physically in the shop, or a discontinued piece we already have. Not the plain "In Stock" sheet flag. */
export function isPhysicalHere(status: string): boolean {
  return (
    status === "here" ||
    status === "here_joined" ||
    status === "here_customer" ||
    status === "here_metal" ||
    status === "here_needs_join" ||
    status === "here_cut_join" ||
    status === "in_stock_chop_join" ||
    status === "readymade" ||
    status === "customer" ||
    status === "shared" ||
    status === "cut_join" ||
    status === "joined" ||
    status === "stretched" ||
    status === "done" ||
    status === "reserved" ||
    status === "disc_here_join" ||
    status === "disc_in_stock_cut"
  );
}

export function statusesInBuckets(...buckets: StatusBucket[]): StockStatus[] {
  return STOCK_STATUSES.filter((item) => buckets.includes(item.bucket)).map((item) => item.id);
}

/** Sheet sizes the shop actually orders. The first size the piece fits, in either orientation, wins. */
export const MAT_ORDER_SIZES: { width: number; height: number; label: string }[] = [
  { width: 32, height: 40, label: "32x40" },
  { width: 40, height: 60, label: "40x60" },
];

export const TILE_MATERIALS: { kind: MaterialKind; label: string }[] = [
  { kind: "frame", label: "Frame" },
  { kind: "top_mat", label: "Top mat" },
  { kind: "second_mat", label: "2nd mat" },
  { kind: "glazing", label: "Glass" },
  { kind: "fillet", label: "Fillet" },
];

/** Custom field name → material kind. Art and DO (Quantity) stay in the Materials section too. */
export const CUSTOM_FIELD_KIND: Record<string, MaterialKind | "art" | "quantity"> = {
  "DO (Quantity)": "quantity",
  Art: "art",
  Frame: "frame",
  "Top Mat": "top_mat",
  "Inner Stacked Frame": "inner_stacked_frame",
  "Fillet(s)": "fillet",
  "2nd Mat": "second_mat",
  "2nd Stacked Frame": "second_stacked_frame",
  Stretcher: "stretcher",
  "3rd Mat": "third_mat",
  "3rd Stacked Frame": "third_stacked_frame",
  "Engraving / Typeset": "engraving",
  Glazing: "glazing",
  "Backing/Mounting": "backing",
  Fabric: "fabric",
};

export type StockStatus = (typeof STOCK_STATUSES)[number]["id"];

const KIND_ALIASES: Record<string, MaterialKind> = {
  frame: "frame",
  moulding: "frame",
  molding: "frame",
  "frame / moulding": "frame",
  mat: "top_mat",
  "top mat": "top_mat",
  top_mat: "top_mat",
  "2nd mat": "second_mat",
  "second mat": "second_mat",
  second_mat: "second_mat",
  "3rd mat": "third_mat",
  "third mat": "third_mat",
  third_mat: "third_mat",
  "inner stacked frame": "inner_stacked_frame",
  inner_stacked_frame: "inner_stacked_frame",
  "2nd stacked frame": "second_stacked_frame",
  second_stacked_frame: "second_stacked_frame",
  "3rd stacked frame": "third_stacked_frame",
  third_stacked_frame: "third_stacked_frame",
  fillet: "fillet",
  "fillet(s)": "fillet",
  fillets: "fillet",
  glazing: "glazing",
  glass: "glazing",
  backing: "backing",
  mounting: "backing",
  "backing/mounting": "backing",
  "backing / mounting": "backing",
  foam: "backing",
  foamcore: "backing",
  "foam core": "backing",
  stretcher: "stretcher",
  fabric: "fabric",
  engraving: "engraving",
  typeset: "engraving",
  "engraving/typeset": "engraving",
  other: "other",
};

const STATUS_ALIASES: Record<string, StockStatus> = {
  in_stock: "in_stock",
  "in stock": "in_stock",
  not_in_stock: "not_in_stock",
  "not in stock": "not_in_stock",
  needs_human_check: "needs_human_check",
  "needs human check": "needs_human_check",
  pending: "needs_human_check",
  verify: "needs_human_check",
  "verify if in-stock": "needs_human_check",
  "verify if in stock": "needs_human_check",
  "check stock": "needs_human_check",
  "status ?": "needs_human_check",
  ordered: "ordered",
  "on order": "ordered",
  on_order: "ordered",
  "order placed": "ordered",
  order_placed: "ordered",
  here: "here",
  to_order: "not_in_stock",
  "to order": "not_in_stock",
  discontinued: "discontinued_attention",
  discontinued_attention: "discontinued_attention",
  "discontinued – not in stock, needs attention": "discontinued_attention",
  "discontinued - not in stock, needs attention": "discontinued_attention",
  "on order sheet": "on_order_sheet",
  on_order_sheet: "on_order_sheet",
  "on spreadsheet": "on_spreadsheet",
  on_spreadsheet: "on_spreadsheet",
  "order after stretch": "order_after_stretch",
  order_after_stretch: "order_after_stretch",
  "mill moulding": "mill_moulding",
  "mill molding": "mill_moulding",
  mill_moulding: "mill_moulding",
  backorder: "backorder",
  "b.o. / os": "backorder",
  "b.o. / o.s.": "backorder",
  "b.o / o.s.": "backorder",
  "b.o./os": "backorder",
  "backordered do not use": "backorder",
  "back ordered do not use": "backorder",
  "here & joined": "here_joined",
  "here and joined": "here_joined",
  here_joined: "here_joined",
  "here (customer)": "here_customer",
  here_customer: "here_customer",
  "here (metal frame)": "here_metal",
  here_metal: "here_metal",
  "here needs join": "here_needs_join",
  here_needs_join: "here_needs_join",
  "here cut & join": "here_cut_join",
  here_cut_join: "here_cut_join",
  "in-stock chop & join": "in_stock_chop_join",
  "in stock chop & join": "in_stock_chop_join",
  in_stock_chop_join: "in_stock_chop_join",
  readymade: "readymade",
  customer: "customer",
  shared: "shared",
  "here or shared do not use": "shared",
  "cut & join": "cut_join",
  cut_join: "cut_join",
  joined: "joined",
  stretched: "stretched",
  done: "done",
  "typeset done": "done",
  reserved: "reserved",
  "disc here & needs joined": "disc_here_join",
  disc_here_join: "disc_here_join",
  "disc in-stock cut & join": "disc_in_stock_cut",
  "disc in stock cut & join": "disc_in_stock_cut",
  disc_in_stock_cut: "disc_in_stock_cut",
};

export function parseKind(value: string): MaterialKind | null {
  return KIND_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function parseStatus(value: string): StockStatus | null {
  return STATUS_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function kindLabel(kind: string): string {
  return MATERIAL_KINDS.find((item) => item.id === kind)?.label ?? kind;
}

export function statusLabel(status: string): string {
  return STOCK_STATUSES.find((item) => item.id === status)?.label ?? status;
}

export function statusShort(status: string): string {
  return STOCK_STATUSES.find((item) => item.id === status)?.short ?? status;
}

export function defaultStatus(kind: string): StockStatus {
  if (
    kind === "frame" ||
    kind === "inner_stacked_frame" ||
    kind === "second_stacked_frame" ||
    kind === "third_stacked_frame"
  ) {
    return "not_in_stock";
  }
  if (kind === "glazing" || kind === "backing") return "in_stock";
  return "needs_human_check";
}

export type CustomFieldType = "list" | "number";

export const CUSTOM_FIELDS: { name: string; type: CustomFieldType; options: string[] }[] = liveBoard.customFields.map(
  (field) => ({
    name: field.name,
    type: field.type as CustomFieldType,
    options: field.options,
  }),
);

const TRELLO_LABEL_HEX: Record<string, string> = {
  green: "#216e4e",
  green_dark: "#164b35",
  green_light: "#4bce97",
  yellow: "#7f5f01",
  yellow_dark: "#533f04",
  yellow_light: "#e2b203",
  orange: "#a54800",
  orange_dark: "#702e00",
  orange_light: "#fea362",
  red: "#ae2e24",
  red_dark: "#5d1f1a",
  red_light: "#f87168",
  purple: "#5e4db2",
  purple_dark: "#352c63",
  purple_light: "#9f8fef",
  blue: "#0055cc",
  blue_dark: "#09326c",
  blue_light: "#579dff",
  sky: "#206a83",
  sky_dark: "#164555",
  sky_light: "#6cc3e0",
  lime: "#4c6b1f",
  lime_dark: "#37471f",
  lime_light: "#94c748",
  pink: "#943d73",
  pink_dark: "#50253f",
  pink_light: "#e774bb",
  black: "#626f86",
  black_dark: "#44546f",
  black_light: "#8590a2",
};

const UNCOLORED_LABEL = "#97a0af";

export const LABELS: { name: string; trelloColor: string | null; color: string }[] = liveBoard.labels.map((label) => ({
  name: label.name,
  trelloColor: label.color,
  color: (label.color && TRELLO_LABEL_HEX[label.color]) || UNCOLORED_LABEL,
}));

export function slugId(prefix: string, name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-");
  return `${prefix}-${slug}`;
}
