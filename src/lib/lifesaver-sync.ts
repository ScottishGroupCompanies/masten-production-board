import { randomUUID } from "crypto";
import { z } from "zod";
import { COMPLETED_LIST_NAME, canonicalListName, sameListName } from "./board-lists";
import { CardError } from "./board-types";
import { all, transaction, type Tx } from "./db";
import { formatSyncStamp } from "./format";

/**
 * Board → Lifesaver completion feed.
 * Records a pending row when a live card enters or leaves Completed.
 * Does not email, text, or write a customer-facing note.
 */

export type SyncDirection = "completed" | "reverted";

export type OpenSyncEvent = {
  id: string;
  cardId: string;
  direction: SyncDirection;
  fromList: string;
  toList: string;
};

export type SyncChange =
  | { kind: "none" }
  | { kind: "delete"; id: string }
  | {
      kind: "upsert";
      id: string | null;
      cardId: string;
      direction: SyncDirection;
      fromList: string;
      toList: string;
      resetError: boolean;
    };

export type LifesaverSyncEvent = {
  id: string;
  cardId: string;
  workOrderNumber: string;
  invoiceNumber: string | null;
  customerName: string;
  direction: SyncDirection;
  fromList: string;
  toList: string;
  createdAt: string;
  lastSyncedLifesaverStatus: string | null;
};

export type LifesaverSyncHistoryEvent = LifesaverSyncEvent & {
  status: "pending" | "done";
  attempts: number;
  error: string | null;
  processedAt: string | null;
  lifesaverStatusBefore: string | null;
  lifesaverStatusAfter: string | null;
};

export type AckInput = {
  id: string;
  ok: boolean;
  lifesaverStatusBefore?: string | null;
  lifesaverStatusAfter?: string | null;
  error?: string | null;
};

export type AckOutcome = {
  id: string;
  status: "done" | "pending" | "missing";
  attempts: number | null;
  error: string | null;
};

const ackSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.string().min(1),
        ok: z.boolean(),
        lifesaverStatusBefore: z.string().nullable().optional(),
        lifesaverStatusAfter: z.string().nullable().optional(),
        error: z.string().nullable().optional(),
      }),
    )
    .min(1)
    .max(100),
});

export function parseAckBody(body: unknown): AckInput[] {
  const parsed = ackSchema.safeParse(body);
  if (!parsed.success) throw new CardError("Provide results: [{ id, ok, lifesaverStatusBefore?, lifesaverStatusAfter?, error? }].");
  return parsed.data.results;
}

export function crossingDirection(fromList: string, toList: string): SyncDirection | null {
  const from = canonicalListName(fromList);
  const to = canonicalListName(toList);
  if (from === to) return null;
  if (to === COMPLETED_LIST_NAME) return "completed";
  if (from === COMPLETED_LIST_NAME) return "reverted";
  return null;
}

/**
 * One pending event per work order.
 * An unprocessed event for this card is replaced by the latest move.
 * If that latest move matches the last successful sync, the pending row is removed.
 * Leaving Completed before a completion was acknowledged is a no-op: Lifesaver was never changed.
 */
export function planLifesaverSync(args: {
  cardId: string;
  workOrderNumber: string | null;
  fromList: string;
  toList: string;
  pending: OpenSyncEvent | null;
  lastSyncedDirection: SyncDirection | null;
  /** Another piece of this work order is still in Completed after this move. */
  stillCompletedCardId?: string | null;
}): SyncChange {
  const workOrder = args.workOrderNumber?.trim() || null;
  if (!workOrder) return { kind: "none" };
  const fromList = canonicalListName(args.fromList);
  const toList = canonicalListName(args.toList);
  if (fromList === toList) return { kind: "none" };

  const desired = crossingDirection(fromList, toList);
  const pending = args.pending;

  if (!desired) {
    if (!pending || pending.cardId !== args.cardId || pending.direction !== "reverted") return { kind: "none" };
    if (sameListName(pending.toList, toList)) return { kind: "none" };
    return {
      kind: "upsert",
      id: pending.id,
      cardId: args.cardId,
      direction: "reverted",
      fromList: canonicalListName(pending.fromList),
      toList,
      resetError: true,
    };
  }

  if (desired === "reverted" && args.stillCompletedCardId) {
    if (args.lastSyncedDirection === "completed") {
      return pending ? { kind: "delete", id: pending.id } : { kind: "none" };
    }
    const kept = args.stillCompletedCardId;
    return {
      kind: "upsert",
      id: pending?.id ?? null,
      cardId: kept,
      direction: "completed",
      fromList: pending?.direction === "completed" ? canonicalListName(pending.fromList) : fromList,
      toList: COMPLETED_LIST_NAME,
      resetError: !pending || pending.direction !== "completed" || pending.cardId !== kept,
    };
  }

  if (pending && shouldDrop(desired, pending, args.cardId, args.lastSyncedDirection)) {
    return { kind: "delete", id: pending.id };
  }

  if (!pending && args.lastSyncedDirection && desired === args.lastSyncedDirection) {
    return { kind: "none" };
  }

  const changed =
    !pending ||
    pending.direction !== desired ||
    !sameListName(pending.toList, toList) ||
    !sameListName(pending.fromList, fromList) ||
    pending.cardId !== args.cardId;

  return {
    kind: "upsert",
    id: pending?.id ?? null,
    cardId: args.cardId,
    direction: desired,
    fromList,
    toList,
    resetError: changed,
  };
}

function shouldDrop(
  desired: SyncDirection,
  pending: OpenSyncEvent,
  cardId: string,
  lastSynced: SyncDirection | null,
): boolean {
  if (lastSynced && desired === lastSynced) return true;
  return (
    pending.cardId === cardId &&
    desired === "reverted" &&
    lastSynced == null &&
    pending.direction === "completed"
  );
}

export function lastSyncedLifesaverStatus(
  direction: SyncDirection,
  before: string | null,
  after: string | null,
): string | null {
  const value = direction === "reverted" ? before : after;
  const trimmed = value?.trim() ?? "";
  return trimmed || null;
}

export function lifesaverNote(args: {
  pending: boolean;
  pendingError: string | null;
  syncedDirection: string | null;
  syncedAt: string | null;
}): string | null {
  if (args.pending) {
    const error = args.pendingError?.trim();
    if (error) return `Lifesaver: failed: ${error}`;
    return "Lifesaver: pending";
  }
  if (args.syncedDirection !== "completed") return null;
  if (!args.syncedAt) return "Lifesaver: Completed ✓";
  return `Lifesaver: Completed ✓ (synced ${formatSyncStamp(args.syncedAt)})`;
}

function asDirection(value: string | null | undefined): SyncDirection | null {
  if (value === "completed" || value === "reverted") return value;
  return null;
}

function blankToNull(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function cleanError(value: string | null | undefined): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "Lifesaver sync failed";
  return text.slice(0, 240);
}

export async function recordLifesaverListChange(
  tx: Tx,
  args: { cardId: string; fromList: string; toList: string },
): Promise<void> {
  const fromList = canonicalListName(args.fromList);
  const toList = canonicalListName(args.toList);
  if (fromList === toList) return;
  const cards = await tx.all<{ work_order_number: string | null }>(
    "select work_order_number from cards where id = ?",
    [args.cardId],
  );
  const workOrder = cards[0]?.work_order_number?.trim() || null;
  if (!workOrder) return;

  const pendingRows = await tx.all<{
    id: string;
    card_id: string;
    direction: string;
    from_list: string;
    to_list: string;
  }>(
    `select id, card_id, direction, from_list, to_list
     from lifesaver_status_events
     where work_order_number = ? and status = 'pending'
     order by created_at asc
     limit 1`,
    [workOrder],
  );
  const doneRows = await tx.all<{ direction: string }>(
    `select direction from lifesaver_status_events
     where work_order_number = ? and status = 'done'
     order by processed_at desc, created_at desc
     limit 1`,
    [workOrder],
  );
  const stillCompleted =
    fromList === COMPLETED_LIST_NAME && toList !== COMPLETED_LIST_NAME
      ? await tx.all<{ id: string }>(
          `select cards.id from cards
           join lists on lists.id = cards.list_id
           where cards.work_order_number = ? and lists.name = ? and cards.id != ?
           limit 1`,
          [workOrder, COMPLETED_LIST_NAME, args.cardId],
        )
      : [];
  const pendingRow = pendingRows[0];
  const pendingDirection = asDirection(pendingRow?.direction);
  const pending: OpenSyncEvent | null =
    pendingRow && pendingDirection
      ? {
          id: pendingRow.id,
          cardId: pendingRow.card_id,
          direction: pendingDirection,
          fromList: pendingRow.from_list,
          toList: pendingRow.to_list,
        }
      : null;
  const plan = planLifesaverSync({
    cardId: args.cardId,
    workOrderNumber: workOrder,
    fromList,
    toList,
    pending,
    lastSyncedDirection: asDirection(doneRows[0]?.direction),
    stillCompletedCardId: stillCompleted[0]?.id ?? null,
  });
  const now = new Date().toISOString();
  if (plan.kind === "delete") {
    await tx.run("delete from lifesaver_status_events where id = ? and status = 'pending'", [plan.id]);
    return;
  }
  if (plan.kind !== "upsert") return;
  if (plan.id) {
    await tx.run(
      `update lifesaver_status_events
       set card_id = ?, direction = ?, from_list = ?, to_list = ?,
           attempts = case when ? = 1 then 0 else attempts end,
           last_error = case when ? = 1 then null else last_error end,
           updated_at = ?
       where id = ? and status = 'pending'`,
      [plan.cardId, plan.direction, plan.fromList, plan.toList, plan.resetError ? 1 : 0, plan.resetError ? 1 : 0, now, plan.id],
    );
    return;
  }
  await tx.run(
    `insert into lifesaver_status_events (
       id, card_id, work_order_number, direction, from_list, to_list, status, attempts, created_at, updated_at
     ) values (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    [randomUUID(), plan.cardId, workOrder, plan.direction, plan.fromList, plan.toList, now, now],
  );
}

export async function deletePendingLifesaverEvents(tx: Tx, cardId: string, workOrderNumber: string | null): Promise<void> {
  if (workOrderNumber?.trim()) {
    await tx.run(
      "delete from lifesaver_status_events where status = 'pending' and (card_id = ? or work_order_number = ?)",
      [cardId, workOrderNumber.trim()],
    );
    return;
  }
  await tx.run("delete from lifesaver_status_events where status = 'pending' and card_id = ?", [cardId]);
}

type EventRow = {
  id: string;
  card_id: string;
  work_order_number: string;
  invoice_number: string | null;
  customer_name: string | null;
  direction: string;
  from_list: string;
  to_list: string;
  status: string;
  attempts: number | bigint;
  last_error: string | null;
  created_at: string;
  processed_at: string | null;
  event_before: string | null;
  event_after: string | null;
  card_before: string | null;
  card_after: string | null;
};

const EVENT_SELECT = `
  select e.id, e.card_id, e.work_order_number, c.invoice_number, c.customer_name,
         e.direction, e.from_list, e.to_list, e.status, e.attempts, e.last_error,
         e.created_at, e.processed_at,
         e.lifesaver_status_before as event_before, e.lifesaver_status_after as event_after,
         c.lifesaver_status_before as card_before, c.lifesaver_status_after as card_after
  from lifesaver_status_events e
  left join cards c on c.id = e.card_id
`;

function toHistoryEvent(row: EventRow): LifesaverSyncHistoryEvent | null {
  const direction = asDirection(row.direction);
  if (!direction) return null;
  const status = row.status === "done" ? "done" : "pending";
  const before = row.event_before ?? row.card_before;
  const after = row.event_after ?? row.card_after;
  return {
    id: row.id,
    cardId: row.card_id,
    workOrderNumber: row.work_order_number,
    invoiceNumber: row.invoice_number?.trim() || null,
    customerName: row.customer_name ?? "",
    direction,
    fromList: row.from_list,
    toList: row.to_list,
    createdAt: row.created_at,
    lastSyncedLifesaverStatus: lastSyncedLifesaverStatus(direction, before, after),
    status,
    attempts: Number(row.attempts ?? 0),
    error: row.last_error,
    processedAt: row.processed_at,
    lifesaverStatusBefore: row.event_before,
    lifesaverStatusAfter: row.event_after,
  };
}

function toPendingEvent(event: LifesaverSyncHistoryEvent): LifesaverSyncEvent {
  return {
    id: event.id,
    cardId: event.cardId,
    workOrderNumber: event.workOrderNumber,
    invoiceNumber: event.invoiceNumber,
    customerName: event.customerName,
    direction: event.direction,
    fromList: event.fromList,
    toList: event.toList,
    createdAt: event.createdAt,
    lastSyncedLifesaverStatus: event.lastSyncedLifesaverStatus,
  };
}

export async function listPendingLifesaverSync(): Promise<LifesaverSyncEvent[]> {
  const rows = await all<EventRow>(
    `${EVENT_SELECT} where e.status = 'pending' order by e.created_at asc, e.id asc`,
  );
  return rows.flatMap((row) => {
    const event = toHistoryEvent(row);
    return event ? [toPendingEvent(event)] : [];
  });
}

export async function listLifesaverSyncHistory(workOrder: string): Promise<{
  workOrderNumber: string;
  events: LifesaverSyncHistoryEvent[];
}> {
  const number = workOrder.trim();
  if (!number) throw new CardError("Provide a work order number.");
  const rows = await all<EventRow>(
    `${EVENT_SELECT} where e.work_order_number = ? order by e.created_at asc, e.id asc`,
    [number],
  );
  return {
    workOrderNumber: number,
    events: rows.flatMap((row) => {
      const event = toHistoryEvent(row);
      return event ? [event] : [];
    }),
  };
}

export async function acknowledgeLifesaverSync(results: AckInput[]): Promise<AckOutcome[]> {
  const outcomes: AckOutcome[] = [];
  await transaction(async (tx) => {
    for (const result of results) {
      const rows = await tx.all<{
        id: string;
        card_id: string;
        work_order_number: string;
        direction: string;
        status: string;
        attempts: number | bigint;
        last_error: string | null;
      }>(
        `select id, card_id, work_order_number, direction, status, attempts, last_error
         from lifesaver_status_events where id = ?`,
        [result.id],
      );
      const event = rows[0];
      if (!event || !asDirection(event.direction)) {
        outcomes.push({ id: result.id, status: "missing", attempts: null, error: null });
        continue;
      }
      if (event.status === "done") {
        outcomes.push({
          id: event.id,
          status: "done",
          attempts: Number(event.attempts ?? 0),
          error: null,
        });
        continue;
      }
      const now = new Date().toISOString();
      if (!result.ok) {
        const error = cleanError(result.error);
        await tx.run(
          `update lifesaver_status_events
           set attempts = attempts + 1, last_error = ?, updated_at = ?
           where id = ? and status = 'pending'`,
          [error, now, event.id],
        );
        outcomes.push({
          id: event.id,
          status: "pending",
          attempts: Number(event.attempts ?? 0) + 1,
          error,
        });
        continue;
      }
      const cards = await tx.all<{ lifesaver_status_before: string | null; lifesaver_status_after: string | null }>(
        "select lifesaver_status_before, lifesaver_status_after from cards where id = ?",
        [event.card_id],
      );
      const current = cards[0];
      const before =
        result.lifesaverStatusBefore === undefined
          ? (current?.lifesaver_status_before ?? null)
          : (blankToNull(result.lifesaverStatusBefore) ?? null);
      const after =
        result.lifesaverStatusAfter === undefined
          ? (current?.lifesaver_status_after ?? null)
          : (blankToNull(result.lifesaverStatusAfter) ?? null);
      await tx.run(
        `update lifesaver_status_events
         set status = 'done', last_error = null, processed_at = ?, updated_at = ?,
             lifesaver_status_before = ?, lifesaver_status_after = ?
         where id = ? and status = 'pending'`,
        [now, now, before, after, event.id],
      );
      await tx.run(
        `update cards
         set lifesaver_status_before = ?, lifesaver_status_after = ?,
             lifesaver_synced_at = ?, lifesaver_synced_direction = ?
         where work_order_number = ?`,
        [before, after, now, event.direction, event.work_order_number],
      );
      outcomes.push({
        id: event.id,
        status: "done",
        attempts: Number(event.attempts ?? 0),
        error: null,
      });
    }
  });
  return outcomes;
}
