import type { MaterialKind, StockStatus } from "@/data/board-schema";

export type MaterialView = {
  id: string;
  kind: MaterialKind;
  itemCode: string;
  vendor: string;
  stockStatus: StockStatus;
  position: number;
  description: string;
  /** null means use detection. 1 forces metal. 0 forces not metal. */
  metalOverride: number | null;
  metal: boolean;
};

export type LabelView = { id: string; name: string; color: string };
export type PersonView = { id: string; name: string };

export type BoardCard = {
  id: string;
  listId: string;
  position: number;
  archived: boolean;
  title: string;
  customerName: string;
  /** Number shown on the card title. Older cards keep the single phone they already had. */
  phone: string;
  phoneCell: string;
  phoneHome: string;
  phoneWork: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  dueDate: string | null;
  startDate: string | null;
  createdAt: string;
  email: string;
  overdue: boolean;
  labels: LabelView[];
  assignees: PersonView[];
  materials: MaterialView[];
  /** Art description, shared mats, and other card text. Used when a code was never stored as a material row. */
  searchText?: string;
  coverAttachmentId: string | null;
  hasPdf: boolean;
  /** True when the card was brought in from Trello and has not been claimed by live intake. */
  historical: boolean;
  /** Short Lifesaver sync line, or null when there is nothing to show. */
  lifesaverNote: string | null;
  /** True after this card has sat in Re-do's. Those pieces do not count toward the monthly goal. */
  wentThroughRedo: boolean;
  /** Full-access quality reject. The completed piece stays on the board and does not count. */
  qualityExcluded: boolean;
};

export type BoardData = {
  today: string;
  revision: string;
  lists: { id: string; name: string; kind: string; position: number }[];
  labels: LabelView[];
  users: { id: string; name: string; email: string; role: string }[];
  cards: BoardCard[];
  completedCounter: import("./completed-counter-model").CompletedCounterView;
};

export type CardDetail = BoardCard & {
  listName: string;
  listKind: string;
  sharedMats: string;
  artDescription: string;
  artLocation: string;
  artCondition: string;
  connectedOrders: string;
  additionalContact: string;
  workingNotes: string;
  sbMat: boolean;
  customerRecordId: string | null;
  customerRecordName: string | null;
  fields: { id: string; name: string; value: string; options: string[] }[];
  notes: { id: string; authorName: string; body: string; createdAt: string }[];
  checklists: { id: string; title: string; items: { id: string; text: string; checked: boolean }[] }[];
  attachments: { id: string; filename: string; mimeType: string; byteSize: number; createdAt: string; isCover: boolean }[];
  activity: { id: string; actorName: string; kind: string; summary: string; createdAt: string }[];
  siblings: { id: string; title: string; listName: string; pieceIndex: number | null }[];
  invoiceMates: { id: string; title: string; listName: string; workOrderNumber: string | null }[];
  linkedOrders: { id: string; title: string; listName: string }[];
  customerRecords: { id: string; name: string }[];
};

export type OrderLine = {
  materialId: string;
  kind: string;
  kindLabel: string;
  itemCode: string;
  vendor: string;
  stockStatus: StockStatus;
  cardId: string;
  customerName: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  pieceIndex: number | null;
  pieceCount: number | null;
  size: string;
  orderSize: string;
  dueDate: string | null;
  overdue: boolean;
  listName: string;
  title: string;
  orderedBy: string | null;
  orderedAt: string | null;
  shareNote: string | null;
  sbMatNote: string | null;
  /** Staff-added To Order line, not taken from a card material. */
  manual: boolean;
  note: string | null;
  /** Live stacked-frame / fillet warning for this order. */
  stackedWarning: boolean;
  metalFrame: boolean;
};

/** In Stock mat or fillet on an active order, with the shop pull mark. */
export type InStockLine = OrderLine & {
  pulled: boolean;
  pulledBy: string | null;
  pulledAt: string | null;
  /** Matching leftover piece or fillet location from Inventory, when the code is on hand. */
  inventoryHint: string | null;
};

export type Actor = { name: string; userId: string | null };

export type CardInput = {
  listName?: string;
  listId?: string;
  forceList?: boolean;
  customerName: string;
  phone?: string;
  phoneCell?: string;
  phoneHome?: string;
  phoneWork?: string;
  /** Lifesaver rows labeled Cell, Home, or Work. Omitted labels are left as they are. */
  phones?: { label: string; number?: string; phone?: string }[];
  email?: string;
  workOrderNumber?: string | null;
  invoiceNumber?: string | null;
  pieceIndex?: number | null;
  pieceCount?: number | null;
  size?: string;
  dimensions?: string;
  dueDate?: string | null;
  startDate?: string | null;
  sharedMats?: string;
  artDescription?: string;
  artLocation?: string;
  artCondition?: string;
  connectedOrders?: string;
  additionalContact?: string;
  customerRecordId?: string | null;
  /** Shadowbox mat charge. Omit to leave the stored flag unchanged. */
  sbMat?: boolean;
  labelNames?: string[];
  assigneeEmails?: string[];
  customFields?: Record<string, string>;
  materials?: { kind: string; itemCode: string; vendor?: string; stockStatus?: string; shopStatus?: string; description?: string }[];
  replaceMaterials?: boolean;
  ensureDefaults?: boolean;
  /** Live intake sets this so a previously imported Trello card becomes a normal shop card. */
  claimLive?: boolean;
};

/** Cards imported from Trello. Live intake and staff-created cards stay `live`. */
export const TRELLO_ORIGIN = "trello";

export class CardError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
