import { kindLabel, parseKind, statusesInBuckets, type MaterialKind, type StockStatus } from "@/data/board-schema";
import { groupClients, type ClientEntry, type ClientSourceCard } from "./client-directory";
import { discontinuedStemSet } from "./discontinued";
import { all, batchAll, get } from "./db";
import { cardTitle, isOverdue, shopToday } from "./format";
import { lifesaverNote } from "./lifesaver-sync";
import { pieceForDisplay } from "./invoice-numbering";
import { sameMatCode, type MatUseRow } from "./mat-in-use";
import { orderListWhere } from "./order-list";
import { isPullableKind, pullItemKey, pullRecordKey, sortInStockLines } from "./in-stock";
import { inventoryHintsForCodes } from "./inventory";
import { MAT_KINDS, codeKey, isOrderableKind, matchesDiscontinued, orderSizeFor } from "./stock";
import { cardHasSbMat, isMatKind, sbMatNoteForCard, shareMatNote, SB_MAT_NOTE } from "./mat-share";
import { listManualOrderHistory, listManualOrderLines, manualOrderSize } from "./manual-orders";
import type { InventoryItem } from "./inventory-model";
import { TRELLO_ORIGIN, type BoardCard, type BoardData, type CardDetail, type InStockLine, type MaterialView, type OrderLine } from "./board-types";
import { getCompletedCounter } from "./completed-counter";
import { looksLikeMetalFrame } from "./metal-frame";
import { stackedWarningForLine } from "./stacked-frame";

type CardRow = {
  id: string;
  list_id: string;
  position: number;
  archived: number;
  customer_name: string;
  phone: string;
  phone_cell?: string;
  phone_home?: string;
  phone_work?: string;
  email?: string;
  work_order_number: string | null;
  invoice_number: string | null;
  piece_index: number | null;
  piece_count: number | null;
  size: string;
  due_date: string | null;
  start_date: string | null;
  shared_mats: string;
  art_description: string;
  art_location: string;
  art_condition: string;
  connected_orders: string;
  additional_contact: string;
  working_notes?: string;
  customer_record_id: string | null;
  created_at?: string;
  origin?: string | null;
  list_name?: string;
  list_kind?: string;
  lifesaver_synced_at?: string | null;
  lifesaver_synced_direction?: string | null;
  sb_mat?: number | null;
  went_through_redo?: number | null;
  quality_excluded?: number | null;
};

function asMaterial(row: {
  id: string;
  kind: string;
  item_code: string;
  vendor: string;
  stock_status: string;
  position: number;
  description?: string | null;
  metal_override?: number | null;
}): MaterialView {
  const description = row.description ?? "";
  const metalOverride = row.metal_override == null ? null : Number(row.metal_override);
  return {
    id: row.id,
    kind: row.kind as MaterialKind,
    itemCode: row.item_code,
    vendor: row.vendor,
    stockStatus: row.stock_status as StockStatus,
    position: Number(row.position),
    description,
    metalOverride,
    metal: looksLikeMetalFrame({
      kind: row.kind,
      itemCode: row.item_code,
      vendor: row.vendor,
      description,
      metalOverride,
    }),
  };
}

async function kindsByCard(cardIds: string[]): Promise<Map<string, { kind: string }[]>> {
  const unique = [...new Set(cardIds.filter(Boolean))];
  const map = new Map<string, { kind: string }[]>();
  if (!unique.length) return map;
  const rows = await all<{ card_id: string; kind: string }>(
    `select card_id, kind from material_lines where card_id in (${unique.map(() => "?").join(", ")})`,
    unique,
  );
  for (const row of rows) {
    const bucket = map.get(row.card_id) ?? [];
    bucket.push({ kind: row.kind });
    map.set(row.card_id, bucket);
  }
  return map;
}

export async function getBoard(): Promise<BoardData> {
  const today = shopToday();
  // One D1 round trip. Twelve parallel reads on a phone reopen overflow the database.
  const [
    lists,
    labels,
    users,
    cards,
    labelLinks,
    assignees,
    materials,
    pdfRows,
    covers,
    revisionRows,
    metaRows,
    pendingSync,
  ] = (await batchAll([
    { sql: "select id, name, kind, position from lists order by position" },
    { sql: "select id, name, color from labels order by position" },
    { sql: "select id, name, email, role from users order by name" },
    { sql: "select * from cards" },
    { sql: "select card_id, label_id from card_labels" },
    { sql: "select card_id, user_id from card_assignees" },
    { sql: "select id, card_id, kind, item_code, vendor, stock_status, position, description, metal_override from material_lines order by position" },
    { sql: "select distinct card_id from attachments where mime_type = 'application/pdf' or filename like '%.pdf'" },
    { sql: "select id, card_id, mime_type from attachments where is_cover = 1" },
    { sql: "select max(updated_at) as revision, count(*) as n from cards" },
    { sql: "select value from meta where key = ?", args: ["board_revision"] },
    { sql: "select work_order_number, last_error from lifesaver_status_events where status = 'pending'" },
  ])) as [
    { id: string; name: string; kind: string; position: number }[],
    { id: string; name: string; color: string }[],
    { id: string; name: string; email: string; role: string }[],
    CardRow[],
    { card_id: string; label_id: string }[],
    { card_id: string; user_id: string }[],
    { id: string; card_id: string; kind: string; item_code: string; vendor: string; stock_status: string; position: number; description: string; metal_override: number | null }[],
    { card_id: string }[],
    { id: string; card_id: string; mime_type: string }[],
    { revision: string | null; n: number | bigint }[],
    { value: string }[],
    { work_order_number: string; last_error: string | null }[],
  ];
  const revisionRow = revisionRows[0];
  const meta = metaRows[0];
  const listKind = new Map(lists.map((list) => [list.id, list.kind]));
  const labelById = new Map(labels.map((label) => [label.id, label]));
  const userById = new Map(users.map((user) => [user.id, user]));
  const labelsByCard = new Map<string, BoardCard["labels"]>();
  for (const link of labelLinks) {
    const label = labelById.get(link.label_id);
    if (!label) continue;
    const bucket = labelsByCard.get(link.card_id) ?? [];
    bucket.push(label);
    labelsByCard.set(link.card_id, bucket);
  }
  const peopleByCard = new Map<string, BoardCard["assignees"]>();
  for (const link of assignees) {
    const user = userById.get(link.user_id);
    if (!user) continue;
    const bucket = peopleByCard.get(link.card_id) ?? [];
    bucket.push({ id: user.id, name: user.name });
    peopleByCard.set(link.card_id, bucket);
  }
  const pdfCardIds = new Set(pdfRows.map((row) => row.card_id));
  const coverByCard = new Map<string, string>();
  for (const cover of covers) {
    if (cover.mime_type.startsWith("image/")) coverByCard.set(cover.card_id, cover.id);
  }
  const materialsByCard = new Map<string, MaterialView[]>();
  for (const row of materials) {
    const bucket = materialsByCard.get(row.card_id) ?? [];
    bucket.push(asMaterial(row));
    materialsByCard.set(row.card_id, bucket);
  }
  const pendingByWorkOrder = new Map<string, string | null>();
  for (const event of pendingSync) pendingByWorkOrder.set(event.work_order_number, event.last_error);
  const ordersByInvoice = new Map<string, (string | null)[]>();
  for (const card of cards) {
    if (card.origin === TRELLO_ORIGIN) continue;
    const invoice = card.invoice_number?.trim();
    if (!invoice) continue;
    const orders = ordersByInvoice.get(invoice) ?? [];
    orders.push(card.work_order_number);
    ordersByInvoice.set(invoice, orders);
  }
  return {
    today,
    revision: `${revisionRow?.revision ?? ""}:${Number(revisionRow?.n ?? 0)}:${meta?.value ?? ""}`,
    lists,
    labels,
    users,
    cards: cards
      .map((card) => {
        const lines = materialsByCard.get(card.id) ?? [];
        const archived = Number(card.archived) === 1;
        const historical = card.origin === TRELLO_ORIGIN;
        const shown = historical
          ? { pieceIndex: card.piece_index, pieceCount: card.piece_count }
          : pieceForDisplay(
              {
                workOrderNumber: card.work_order_number,
                pieceIndex: card.piece_index,
                pieceCount: card.piece_count,
              },
              ordersByInvoice.get(card.invoice_number?.trim() ?? "") ?? [],
            );
        return {
          id: card.id,
          listId: card.list_id,
          position: Number(card.position),
          archived,
          title: cardTitle({
            customerName: card.customer_name,
            workOrderNumber: card.work_order_number,
            invoiceNumber: card.invoice_number,
            pieceIndex: shown.pieceIndex,
            pieceCount: shown.pieceCount,
            size: card.size,
            phone: card.phone,
          }),
          customerName: card.customer_name,
          phone: card.phone,
          phoneCell: card.phone_cell ?? "",
          phoneHome: card.phone_home ?? "",
          phoneWork: card.phone_work ?? "",
          workOrderNumber: card.work_order_number,
          invoiceNumber: card.invoice_number,
          pieceIndex: shown.pieceIndex,
          pieceCount: shown.pieceCount,
          size: card.size,
          dueDate: card.due_date,
          startDate: card.start_date,
          createdAt: card.created_at ?? "",
          email: card.email ?? "",
          overdue: isOverdue(card.due_date, listKind.get(card.list_id) ?? "production", archived, today),
          labels: labelsByCard.get(card.id) ?? [],
          assignees: peopleByCard.get(card.id) ?? [],
          materials: lines,
          searchText: [card.art_description, card.shared_mats, card.additional_contact, card.connected_orders, card.art_location, card.working_notes]
            .filter(Boolean)
            .join("\n"),
          coverAttachmentId: coverByCard.get(card.id) ?? null,
          hasPdf: pdfCardIds.has(card.id),
          historical,
          wentThroughRedo: Number(card.went_through_redo) === 1,
          qualityExcluded: Number(card.quality_excluded) === 1,
          lifesaverNote: lifesaverNote({
            pending: card.work_order_number ? pendingByWorkOrder.has(card.work_order_number) : false,
            pendingError: card.work_order_number ? (pendingByWorkOrder.get(card.work_order_number) ?? null) : null,
            syncedDirection: card.lifesaver_synced_direction ?? null,
            syncedAt: card.lifesaver_synced_at ?? null,
          }),
        } satisfies BoardCard;
      })
      .sort((a, b) => a.position - b.position),
    completedCounter: await getCompletedCounter(),
  };
}

export async function getCard(id: string, existingBoard?: BoardData): Promise<CardDetail | null> {
  const boardData = existingBoard ?? await getBoard();
  const card = boardData.cards.find((item) => item.id === id);
  if (!card) return null;
  const row = await get<CardRow>(
    `select cards.*, lists.name as list_name, lists.kind as list_kind
     from cards join lists on lists.id = cards.list_id where cards.id = ?`,
    [id],
  );
  if (!row) return null;
  const fields = await all<{ id: string; name: string; option_label: string | null }>(
    `select custom_fields.id, custom_fields.name, card_field_values.option_label
     from custom_fields
     left join card_field_values on card_field_values.field_id = custom_fields.id and card_field_values.card_id = ?
     order by custom_fields.position`,
    [id],
  );
  const options = await all<{ field_id: string; label: string }>(
    "select field_id, label from custom_field_options order by position",
  );
  const optionsByField = new Map<string, string[]>();
  for (const option of options) {
    const bucket = optionsByField.get(option.field_id) ?? [];
    bucket.push(option.label);
    optionsByField.set(option.field_id, bucket);
  }
  const notes = await all<{ id: string; author_name: string; body: string; created_at: string }>(
    "select id, author_name, body, created_at from notes where card_id = ? order by created_at desc",
    [id],
  );
  const checklists = await all<{ id: string; title: string }>(
    "select id, title from checklists where card_id = ? order by position",
    [id],
  );
  const items = await all<{ id: string; checklist_id: string; text: string; checked: number }>(
    `select checklist_items.id, checklist_items.checklist_id, checklist_items.text, checklist_items.checked
     from checklist_items join checklists on checklists.id = checklist_items.checklist_id
     where checklists.card_id = ? order by checklist_items.position`,
    [id],
  );
  const attachments = await all<{ id: string; filename: string; mime_type: string; byte_size: number; created_at: string; is_cover: number }>(
    "select id, filename, mime_type, byte_size, created_at, is_cover from attachments where card_id = ? order by created_at",
    [id],
  );
  const activity = await all<{ id: string; actor_name: string; kind: string; summary: string; created_at: string }>(
    "select id, actor_name, kind, summary, created_at from activity where card_id = ? order by created_at desc",
    [id],
  );
  const customer = row.customer_record_id
    ? await get<{ customer_name: string }>("select customer_name from cards where id = ?", [row.customer_record_id])
    : undefined;
  const siblings = row.work_order_number
    ? await all<CardRow & { list_name: string }>(
        `select cards.*, lists.name as list_name from cards join lists on lists.id = cards.list_id
         where cards.work_order_number = ? and cards.id != ? order by cards.piece_index`,
        [row.work_order_number, id],
      )
    : [];
  const invoiceMates = row.invoice_number
    ? await all<CardRow & { list_name: string }>(
        `select cards.*, lists.name as list_name from cards join lists on lists.id = cards.list_id
         where cards.invoice_number = ? and cards.id != ?
           and (cards.work_order_number is null or cards.work_order_number != ?)
         order by cards.work_order_number, cards.piece_index`,
        [row.invoice_number, id, row.work_order_number ?? ""],
      )
    : [];
  const linked = await all<CardRow & { list_name: string }>(
    `select cards.*, lists.name as list_name from cards join lists on lists.id = cards.list_id
     where cards.customer_record_id = ? order by cards.work_order_number, cards.piece_index`,
    [id],
  );
  const customerList = await get<{ id: string }>("select id from lists where name = ?", ["Master Customer List"]);
  const customerRecords = customerList
    ? await all<{ id: string; customer_name: string }>(
        "select id, customer_name from cards where list_id = ? and archived = 0 order by customer_name",
        [customerList.id],
      )
    : [];
  const titleOf = (item: CardRow) => {
    const shown = item.origin === TRELLO_ORIGIN
      ? { pieceIndex: item.piece_index, pieceCount: item.piece_count }
      : pieceForDisplay(
          {
            workOrderNumber: item.work_order_number,
            pieceIndex: item.piece_index,
            pieceCount: item.piece_count,
          },
          boardData.cards
            .filter((mate) => !mate.historical && mate.invoiceNumber && mate.invoiceNumber === item.invoice_number)
            .map((mate) => mate.workOrderNumber),
        );
    return cardTitle({
      customerName: item.customer_name,
      workOrderNumber: item.work_order_number,
      invoiceNumber: item.invoice_number,
      pieceIndex: shown.pieceIndex,
      pieceCount: shown.pieceCount,
      size: item.size,
      phone: item.phone,
    });
  };
  return {
    ...card,
    listName: row.list_name ?? "",
    listKind: row.list_kind ?? "production",
    sharedMats: row.shared_mats,
    artDescription: row.art_description,
    artLocation: row.art_location,
    artCondition: row.art_condition,
    connectedOrders: row.connected_orders,
    additionalContact: row.additional_contact,
    workingNotes: row.working_notes ?? "",
    sbMat: cardHasSbMat({
      sbMat: row.sb_mat,
      artDescription: row.art_description,
      workingNotes: row.working_notes,
      sharedMats: row.shared_mats,
    }),
    customerRecordId: row.customer_record_id,
    customerRecordName: customer?.customer_name ?? null,
    fields: fields.map((field) => ({
      id: field.id,
      name: field.name,
      value: field.option_label ?? "",
      options: optionsByField.get(field.id) ?? [],
    })),
    notes: notes.map((note) => ({ id: note.id, authorName: note.author_name, body: note.body, createdAt: note.created_at })),
    checklists: checklists.filter((list) => card.historical || list.title !== "Production").map((list) => ({
      id: list.id,
      title: list.title,
      items: items
        .filter((item) => item.checklist_id === list.id)
        .map((item) => ({ id: item.id, text: item.text, checked: Number(item.checked) === 1 })),
    })),
    attachments: attachments.map((file) => ({
      id: file.id,
      filename: file.filename,
      mimeType: file.mime_type,
      byteSize: Number(file.byte_size),
      createdAt: file.created_at,
      isCover: Number(file.is_cover) === 1,
    })),
    activity: activity.map((event) => ({
      id: event.id,
      actorName: event.actor_name,
      kind: event.kind,
      summary: event.summary,
      createdAt: event.created_at,
    })),
    siblings: siblings.map((sibling) => ({
      id: sibling.id,
      title: titleOf(sibling),
      listName: sibling.list_name ?? "",
      pieceIndex: sibling.piece_index,
    })),
    invoiceMates: invoiceMates.map((mate) => ({
      id: mate.id,
      title: titleOf(mate),
      listName: mate.list_name ?? "",
      workOrderNumber: mate.work_order_number,
    })),
    linkedOrders: linked.map((order) => ({ id: order.id, title: titleOf(order), listName: order.list_name ?? "" })),
    customerRecords: customerRecords.map((record) => ({ id: record.id, name: record.customer_name })),
  };
}

export async function getToOrder(): Promise<{ today: string; lines: OrderLine[] }> {
  const today = shopToday();
  const stems = await discontinuedStemSet();
  const purchasing = statusesInBuckets("to_order", "on_order");
  const rows = await all<{
    id: string;
    kind: string;
    item_code: string;
    vendor: string;
    stock_status: string;
    ordered_by: string | null;
    ordered_at: string | null;
    description: string;
    metal_override: number | null;
    card_id: string;
    origin: string | null;
    customer_name: string;
    work_order_number: string | null;
    invoice_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
    size: string;
    phone: string;
    due_date: string | null;
    list_name: string;
    list_kind: string;
    sb_mat: number | null;
    art_description: string;
    working_notes: string | null;
    shared_mats: string;
  }>(
    `select material_lines.id, material_lines.kind, material_lines.item_code, material_lines.vendor, material_lines.stock_status,
            material_lines.ordered_by, material_lines.ordered_at, material_lines.description, material_lines.metal_override,
            cards.id as card_id, cards.origin, cards.customer_name, cards.work_order_number, cards.invoice_number, cards.piece_index,
            cards.piece_count, cards.size, cards.phone, cards.due_date, cards.sb_mat, cards.art_description, cards.working_notes, cards.shared_mats,
            lists.name as list_name, lists.kind as list_kind
     from material_lines
     join cards on cards.id = material_lines.card_id
     join lists on lists.id = cards.list_id
     where material_lines.stock_status in (${purchasing.map(() => "?").join(", ")})
       and cards.archived = 0 and lists.kind = 'production'
     order by material_lines.vendor, cards.due_date`,
    purchasing,
  );
  const invoiceOrders = await workOrdersByInvoice(rows.map((row) => row.invoice_number));
  const matUses = await activeMatUseRows();
  // One line per material row. Same code on two pieces stays two lines.
  const lines = rows.filter((row) => isOrderableKind(row.kind) && !matchesDiscontinued(row.item_code, stems)).map((row) => {
      const shown = row.origin === TRELLO_ORIGIN
        ? { pieceIndex: row.piece_index, pieceCount: row.piece_count }
        : pieceForDisplay(
            {
              workOrderNumber: row.work_order_number,
              pieceIndex: row.piece_index,
              pieceCount: row.piece_count,
            },
            invoiceOrders.get(row.invoice_number?.trim() ?? "") ?? [],
          );
      return {
      materialId: row.id,
      kind: row.kind,
      kindLabel: kindLabel(row.kind),
      itemCode: row.item_code,
      vendor: row.vendor || "Unassigned vendor",
      stockStatus: row.stock_status as StockStatus,
      cardId: row.card_id,
      customerName: row.customer_name,
      workOrderNumber: row.work_order_number,
      invoiceNumber: row.invoice_number,
      pieceIndex: shown.pieceIndex,
      pieceCount: shown.pieceCount,
      size: row.size,
      orderSize: orderSizeFor(row.kind, row.size),
      dueDate: row.due_date,
      overdue: isOverdue(row.due_date, row.list_kind, false, today),
      listName: row.list_name,
      orderedBy: row.ordered_by,
      orderedAt: row.ordered_at,
      title: cardTitle({
        customerName: row.customer_name,
        workOrderNumber: row.work_order_number,
        invoiceNumber: row.invoice_number,
        pieceIndex: shown.pieceIndex,
        pieceCount: shown.pieceCount,
        size: row.size,
        phone: row.phone,
      }),
      shareNote: isMatKind(row.kind)
        ? shareMatNote(row.item_code, { cardId: row.card_id, workOrderNumber: row.work_order_number }, matUses)
        : null,
      sbMatNote: isMatKind(row.kind)
        ? sbMatNoteForCard(cardHasSbMat({
            sbMat: row.sb_mat,
            artDescription: row.art_description,
            workingNotes: row.working_notes,
            sharedMats: row.shared_mats,
          }))
        : null,
      manual: false,
      note: null,
      stackedWarning: false,
      metalFrame: looksLikeMetalFrame({
        kind: row.kind,
        itemCode: row.item_code,
        vendor: row.vendor,
        description: row.description,
        metalOverride: row.metal_override,
      }),
    };
    });
  const manual = await manualOrderLines(matUses, stems);
  return { today, lines: await withOrderFlags([...lines, ...manual]) };
}

async function withOrderFlags(lines: OrderLine[]): Promise<OrderLine[]> {
  const kinds = await kindsByCard(lines.map((line) => line.cardId));
  return lines.map((line) => ({
    ...line,
    stackedWarning: stackedWarningForLine(line.kind, kinds.get(line.cardId) ?? []),
  }));
}

async function manualOrderLines(
  matUses: MatUseRow[],
  stems: Awaited<ReturnType<typeof discontinuedStemSet>>,
): Promise<OrderLine[]> {
  const rows = await listManualOrderLines();
  const workOrders = [...new Set(rows.map((row) => row.work_order_number.trim()).filter(Boolean))];
  const linked = workOrders.length
    ? await all<{
        id: string;
        customer_name: string;
        work_order_number: string | null;
        invoice_number: string | null;
        sb_mat: number | null;
        art_description: string;
        working_notes: string | null;
        shared_mats: string;
        list_name: string;
      }>(
        `select cards.id, cards.customer_name, cards.work_order_number, cards.invoice_number,
                cards.sb_mat, cards.art_description, cards.working_notes, cards.shared_mats, lists.name as list_name
         from cards join lists on lists.id = cards.list_id
         where cards.archived = 0 and lists.kind = 'production'
           and cards.work_order_number in (${workOrders.map(() => "?").join(", ")})
         order by cards.piece_index`,
        workOrders,
      )
    : [];
  const byWorkOrder = new Map<string, (typeof linked)[number]>();
  const sbOrders = new Set<string>();
  for (const card of linked) {
    const workOrder = card.work_order_number?.trim() ?? "";
    if (!workOrder) continue;
    if (!byWorkOrder.has(workOrder)) byWorkOrder.set(workOrder, card);
    if (cardHasSbMat({
      sbMat: card.sb_mat,
      artDescription: card.art_description,
      workingNotes: card.working_notes,
      sharedMats: card.shared_mats,
    })) {
      sbOrders.add(workOrder);
    }
  }
  return rows
    .filter((row) => isOrderableKind(row.kind) && !matchesDiscontinued(row.item_code, stems))
    .map((row) => {
      const workOrder = row.work_order_number.trim();
      const card = workOrder ? byWorkOrder.get(workOrder) : undefined;
      const size = manualOrderSize(row.size_text, row.quantity);
      return {
        materialId: row.id,
        kind: row.kind,
        kindLabel: kindLabel(row.kind),
        itemCode: row.item_code,
        vendor: row.vendor || "Manual",
        stockStatus: row.stock_status as StockStatus,
        cardId: card?.id ?? "",
        customerName: row.customer_name.trim() || card?.customer_name || (workOrder ? `W.O. ${workOrder}` : "Manual order"),
        workOrderNumber: workOrder || null,
        invoiceNumber: card?.invoice_number ?? null,
        pieceIndex: null,
        pieceCount: null,
        size,
        orderSize: size || "—",
        dueDate: null,
        overdue: false,
        listName: card?.list_name || "Manual",
        orderedBy: row.ordered_by,
        orderedAt: row.ordered_at,
        title: row.note || row.item_code,
        shareNote: isMatKind(row.kind) && row.item_code
          ? shareMatNote(row.item_code, { cardId: card?.id ?? null, workOrderNumber: workOrder || null }, matUses)
          : null,
        sbMatNote: isMatKind(row.kind) && workOrder && sbOrders.has(workOrder) ? SB_MAT_NOTE : null,
        manual: true,
        note: row.note || null,
        stackedWarning: false,
        metalFrame: looksLikeMetalFrame({ kind: row.kind, itemCode: row.item_code, vendor: row.vendor }),
      };
    });
}

export async function getOrderedHistory(): Promise<OrderLine[]> {
  const today = shopToday();
  const stems = await discontinuedStemSet();
  const rows = await all<{
    id: string;
    kind: string;
    item_code: string;
    vendor: string;
    stock_status: string;
    ordered_by: string | null;
    ordered_at: string | null;
    description: string;
    metal_override: number | null;
    card_id: string;
    origin: string | null;
    customer_name: string;
    work_order_number: string | null;
    invoice_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
    size: string;
    phone: string;
    due_date: string | null;
    list_name: string;
    list_kind: string;
  }>(
    `select material_lines.id, material_lines.kind, material_lines.item_code, material_lines.vendor, material_lines.stock_status,
            material_lines.ordered_by, material_lines.ordered_at, material_lines.description, material_lines.metal_override,
            cards.id as card_id, cards.origin, cards.customer_name, cards.work_order_number, cards.invoice_number, cards.piece_index,
            cards.piece_count, cards.size, cards.phone, cards.due_date, lists.name as list_name, lists.kind as list_kind
     from material_lines
     join cards on cards.id = material_lines.card_id
     join lists on lists.id = cards.list_id
     where cards.archived = 0 and lists.kind = 'production'
       and material_lines.ordered_at is not null and material_lines.ordered_at != ''
     order by material_lines.ordered_at desc`,
  );
  const invoiceOrders = await workOrdersByInvoice(rows.map((row) => row.invoice_number));
  const cardLines = rows
    .filter((row) => isOrderableKind(row.kind) && !matchesDiscontinued(row.item_code, stems))
    .map((row) => {
      const shown = row.origin === TRELLO_ORIGIN
        ? { pieceIndex: row.piece_index, pieceCount: row.piece_count }
        : pieceForDisplay(
            { workOrderNumber: row.work_order_number, pieceIndex: row.piece_index, pieceCount: row.piece_count },
            invoiceOrders.get(row.invoice_number?.trim() ?? "") ?? [],
          );
      return {
        materialId: row.id,
        kind: row.kind,
        kindLabel: kindLabel(row.kind),
        itemCode: row.item_code,
        vendor: row.vendor || "Unassigned vendor",
        stockStatus: row.stock_status as StockStatus,
        cardId: row.card_id,
        customerName: row.customer_name,
        workOrderNumber: row.work_order_number,
        invoiceNumber: row.invoice_number,
        pieceIndex: shown.pieceIndex,
        pieceCount: shown.pieceCount,
        size: row.size,
        orderSize: orderSizeFor(row.kind, row.size),
        dueDate: row.due_date,
        overdue: isOverdue(row.due_date, row.list_kind, false, today),
        listName: row.list_name,
        orderedBy: row.ordered_by,
        orderedAt: row.ordered_at,
        title: cardTitle({
          customerName: row.customer_name,
          workOrderNumber: row.work_order_number,
          invoiceNumber: row.invoice_number,
          pieceIndex: shown.pieceIndex,
          pieceCount: shown.pieceCount,
          size: row.size,
          phone: row.phone,
        }),
        shareNote: null,
        sbMatNote: null,
        manual: false,
        note: null,
        stackedWarning: false,
        metalFrame: looksLikeMetalFrame({
          kind: row.kind,
          itemCode: row.item_code,
          vendor: row.vendor,
          description: row.description,
          metalOverride: row.metal_override,
        }),
      } satisfies OrderLine;
    });
  const manualRows = await listManualOrderHistory();
  const manualOrders = [...new Set(manualRows.map((row) => row.work_order_number.trim()).filter(Boolean))];
  const manualCards = manualOrders.length
    ? await all<{ id: string; work_order_number: string | null }>(
        `select cards.id, cards.work_order_number
         from cards join lists on lists.id = cards.list_id
         where cards.archived = 0 and lists.kind = 'production'
           and cards.work_order_number in (${manualOrders.map(() => "?").join(", ")})
         order by cards.piece_index`,
        manualOrders,
      )
    : [];
  const cardByWorkOrder = new Map<string, string>();
  for (const card of manualCards) {
    const workOrder = card.work_order_number?.trim() ?? "";
    if (workOrder && !cardByWorkOrder.has(workOrder)) cardByWorkOrder.set(workOrder, card.id);
  }
  const manual = manualRows
    .filter((row) => isOrderableKind(row.kind) && !matchesDiscontinued(row.item_code, stems))
    .map((row) => {
      const size = manualOrderSize(row.size_text, row.quantity);
      return {
        materialId: row.id,
        kind: row.kind,
        kindLabel: kindLabel(row.kind),
        itemCode: row.item_code,
        vendor: row.vendor || "Manual",
        stockStatus: row.stock_status as StockStatus,
        cardId: cardByWorkOrder.get(row.work_order_number.trim()) ?? "",
        customerName: row.customer_name.trim() || (row.work_order_number ? `W.O. ${row.work_order_number}` : "Manual order"),
        workOrderNumber: row.work_order_number.trim() || null,
        invoiceNumber: null,
        pieceIndex: null,
        pieceCount: null,
        size,
        orderSize: size || "—",
        dueDate: null,
        overdue: false,
        listName: "Manual",
        orderedBy: row.ordered_by,
        orderedAt: row.ordered_at,
        title: row.note || row.item_code,
        shareNote: null,
        sbMatNote: null,
        manual: true,
        note: row.note || null,
        stackedWarning: false,
        metalFrame: looksLikeMetalFrame({ kind: row.kind, itemCode: row.item_code, vendor: row.vendor }),
      } satisfies OrderLine;
    });
  return withOrderFlags([...cardLines, ...manual]);
}

export async function getInStock(): Promise<{ today: string; lines: InStockLine[]; revision: string }> {
  const today = shopToday();
  const rows = await all<{
    id: string;
    kind: string;
    item_code: string;
    vendor: string;
    stock_status: string;
    card_id: string;
    origin: string | null;
    customer_name: string;
    work_order_number: string | null;
    invoice_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
    size: string;
    phone: string;
    due_date: string | null;
    list_name: string;
    list_kind: string;
    sb_mat: number | null;
    art_description: string;
    working_notes: string | null;
    shared_mats: string;
  }>(
    `select material_lines.id, material_lines.kind, material_lines.item_code, material_lines.vendor, material_lines.stock_status,
            cards.id as card_id, cards.origin, cards.customer_name, cards.work_order_number, cards.invoice_number, cards.piece_index,
            cards.piece_count, cards.size, cards.phone, cards.due_date, cards.sb_mat, cards.art_description, cards.working_notes, cards.shared_mats,
            lists.name as list_name, lists.kind as list_kind
     from material_lines
     join cards on cards.id = material_lines.card_id
     join lists on lists.id = cards.list_id
     where material_lines.stock_status = 'in_stock'
       and cards.archived = 0 and lists.kind = 'production'
     order by material_lines.vendor, cards.due_date`,
  );
  const pullable = rows.filter((row) => isPullableKind(row.kind) && pullItemKey(row.item_code));
  const pulls = await all<{
    card_id: string;
    kind: string;
    item_key: string;
    pulled: number;
    pulled_by: string | null;
    pulled_at: string | null;
  }>("select card_id, kind, item_key, pulled, pulled_by, pulled_at from in_stock_pulls where pulled = 1");
  const pulledByKey = new Map(pulls.map((row) => [`${row.card_id}\n${row.kind}\n${row.item_key}`, row]));
  const invoiceOrders = await workOrdersByInvoice(pullable.map((row) => row.invoice_number));
  let inventoryHints = new Map<string, string>();
  try {
    inventoryHints = await inventoryHintsForCodes(pullable.map((row) => row.item_code));
  } catch {
    inventoryHints = new Map();
  }
  const matUses = await activeMatUseRows();
  const [revisionRow, meta] = await Promise.all([
    get<{ revision: string | null; n: number | bigint }>("select max(updated_at) as revision, count(*) as n from cards"),
    get<{ value: string }>("select value from meta where key = ?", ["board_revision"]),
  ]);
  const lines = sortInStockLines(
    pullable.map((row) => {
      const kind = parseKind(row.kind) ?? row.kind;
      const shown = row.origin === TRELLO_ORIGIN
        ? { pieceIndex: row.piece_index, pieceCount: row.piece_count }
        : pieceForDisplay(
            {
              workOrderNumber: row.work_order_number,
              pieceIndex: row.piece_index,
              pieceCount: row.piece_count,
            },
            invoiceOrders.get(row.invoice_number?.trim() ?? "") ?? [],
          );
      const pull = pulledByKey.get(pullRecordKey(row.card_id, kind, row.item_code));
      return {
        materialId: row.id,
        kind,
        kindLabel: kindLabel(kind),
        itemCode: row.item_code,
        vendor: row.vendor || "Unassigned vendor",
        stockStatus: row.stock_status as StockStatus,
        cardId: row.card_id,
        customerName: row.customer_name,
        workOrderNumber: row.work_order_number,
        invoiceNumber: row.invoice_number,
        pieceIndex: shown.pieceIndex,
        pieceCount: shown.pieceCount,
        size: row.size,
        orderSize: orderSizeFor(kind, row.size),
        dueDate: row.due_date,
        overdue: isOverdue(row.due_date, row.list_kind, false, today),
        listName: row.list_name,
        orderedBy: null,
        orderedAt: null,
        title: cardTitle({
          customerName: row.customer_name,
          workOrderNumber: row.work_order_number,
          invoiceNumber: row.invoice_number,
          pieceIndex: shown.pieceIndex,
          pieceCount: shown.pieceCount,
          size: row.size,
          phone: row.phone,
        }),
        pulled: Boolean(pull && Number(pull.pulled) === 1),
        pulledBy: pull?.pulled_by ?? null,
        pulledAt: pull?.pulled_at ?? null,
        inventoryHint: inventoryHints.get(codeKey(row.item_code)) ?? inventoryHints.get(`${codeKey(row.item_code)}D`) ?? null,
        shareNote: isMatKind(kind)
          ? shareMatNote(row.item_code, { cardId: row.card_id, workOrderNumber: row.work_order_number }, matUses)
          : null,
        sbMatNote: isMatKind(kind)
          ? sbMatNoteForCard(cardHasSbMat({
              sbMat: row.sb_mat,
              artDescription: row.art_description,
              workingNotes: row.working_notes,
              sharedMats: row.shared_mats,
            }))
          : null,
        manual: false,
        note: null,
        stackedWarning: false,
        metalFrame: false,
      };
    }),
  );
  const flagged = await withOrderFlags(lines);
  return {
    today,
    lines: flagged as InStockLine[],
    revision: `${revisionRow?.revision ?? ""}:${Number(revisionRow?.n ?? 0)}:${meta?.value ?? ""}`,
  };
}

async function workOrdersByInvoice(invoices: (string | null)[]): Promise<Map<string, (string | null)[]>> {
  const map = new Map<string, (string | null)[]>();
  const unique = [...new Set(invoices.flatMap((invoice) => {
    const trimmed = invoice?.trim();
    return trimmed ? [trimmed] : [];
  }))];
  for (let index = 0; index < unique.length; index += 80) {
    const chunk = unique.slice(index, index + 80);
    const rows = await all<{ invoice_number: string; work_order_number: string | null }>(
      `select invoice_number, work_order_number from cards
       where invoice_number in (${chunk.map(() => "?").join(", ")})
         and coalesce(origin, 'live') != 'trello'`,
      chunk,
    );
    for (const row of rows) {
      const invoice = row.invoice_number.trim();
      const orders = map.get(invoice) ?? [];
      orders.push(row.work_order_number);
      map.set(invoice, orders);
    }
  }
  return map;
}

export async function getAttachment(id: string) {
  return get<{ id: string; card_id: string; filename: string; mime_type: string; storage_key: string }>(
    "select id, card_id, filename, mime_type, storage_key from attachments where id = ?",
    [id],
  );
}

export async function piecesForWorkOrder(workOrder: string) {
  return all<{ id: string; piece_index: number | null; list_id: string }>(
    "select id, piece_index, list_id from cards where work_order_number = ? order by piece_index",
    [workOrder],
  );
}

export async function boardLists() {
  return all<{ id: string; name: string; kind: string; position: number }>(
    "select id, name, kind, position from lists order by position",
  );
}

function optionalInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Mat lines on open production cards, in board order.
 * Archived cards are omitted, including imported Trello history that was closed
 * or parked on Ready to be Archived. Done lists (Completed, Ready to be Archived)
 * are omitted even when the import left the archived flag unset. Utility lists are omitted.
 */
export async function annotateInventoryItems(items: InventoryItem[]): Promise<InventoryItem[]> {
  const matUses = await activeMatUseRows();
  const cards = await all<{
    work_order_number: string | null;
    sb_mat: number | null;
    art_description: string;
    working_notes: string | null;
    shared_mats: string;
    archived: number;
    list_kind: string;
  }>(
    `select cards.work_order_number, cards.sb_mat, cards.art_description, cards.working_notes, cards.shared_mats,
            cards.archived, lists.kind as list_kind
     from cards join lists on lists.id = cards.list_id
     where cards.archived = 0 and lists.kind = 'production' and cards.work_order_number is not null`,
  );
  const sbOrders = new Set<string>();
  for (const card of cards) {
    const workOrder = card.work_order_number?.trim() ?? "";
    if (!workOrder) continue;
    if (cardHasSbMat({
      sbMat: card.sb_mat,
      artDescription: card.art_description,
      workingNotes: card.working_notes,
      sharedMats: card.shared_mats,
    })) {
      sbOrders.add(workOrder);
    }
  }
  return items.map((item) => {
    if (item.kind !== "mat") return { ...item, shareNote: null, sbMatNote: null };
    const reserved = [...item.notes.matchAll(/For W\.O\.\s*([A-Za-z0-9-]+)/gi)].map((match) => match[1]);
    const shareNote = shareMatNote(item.code, { workOrderNumber: reserved[0] ?? null }, matUses);
    const reservedSb = reserved.some((workOrder) => sbOrders.has(workOrder));
    const codeSb = matUses.some((row) => sameMatCode(item.code, row.itemCode) && row.workOrderNumber && sbOrders.has(row.workOrderNumber));
    return { ...item, shareNote, sbMatNote: reservedSb || codeSb ? SB_MAT_NOTE : null };
  });
}

export async function activeMatUseRows(): Promise<MatUseRow[]> {
  const kinds = [...MAT_KINDS];
  const rows = await all<{
    kind: string;
    item_code: string;
    stock_status: string;
    card_id: string;
    customer_name: string;
    work_order_number: string | null;
    invoice_number: string | null;
    piece_index: number | null;
    piece_count: number | null;
    size: string;
    archived: number;
    list_name: string;
    list_kind: string;
  }>(
    `select material_lines.kind, material_lines.item_code, material_lines.stock_status,
            cards.id as card_id, cards.customer_name, cards.work_order_number, cards.invoice_number,
            cards.piece_index, cards.piece_count, cards.size, cards.archived,
            lists.name as list_name, lists.kind as list_kind
     from material_lines
     join cards on cards.id = material_lines.card_id
     join lists on lists.id = cards.list_id
     where cards.archived = 0
       and lists.kind = 'production'
       and material_lines.kind in (${kinds.map(() => "?").join(", ")})
     order by lists.position, cards.position, material_lines.position`,
    kinds,
  );
  return rows.map((row) => ({
    kind: row.kind,
    itemCode: row.item_code,
    stockStatus: row.stock_status,
    cardId: row.card_id,
    customerName: row.customer_name,
    workOrderNumber: row.work_order_number,
    invoiceNumber: row.invoice_number,
    pieceIndex: optionalInt(row.piece_index),
    pieceCount: optionalInt(row.piece_count),
    finishedSize: row.size,
    listName: row.list_name,
    listKind: row.list_kind,
    archived: Number(row.archived) === 1,
  }));
}

export type IntakeOrderSummary = {
  cardId: string;
  workOrderNumber: string | null;
  invoiceNumber: string | null;
  customerName: string;
  list: string;
  listKind: string;
  archived: boolean;
  finishedSize: string;
  pieceIndex: number | null;
  pieceCount: number | null;
};

export async function listWorkOrders(filter: { listId: string | null; active: boolean | null }): Promise<IntakeOrderSummary[]> {
  const where = orderListWhere(filter);
  const rows = await all<{
    id: string;
    work_order_number: string | null;
    invoice_number: string | null;
    customer_name: string;
    archived: number;
    size: string;
    piece_index: number | null;
    piece_count: number | null;
    list_name: string;
    list_kind: string;
  }>(
    `select cards.id, cards.work_order_number, cards.invoice_number, cards.customer_name,
            cards.archived, cards.size, cards.piece_index, cards.piece_count,
            lists.name as list_name, lists.kind as list_kind
     from cards
     join lists on lists.id = cards.list_id
     ${where.clause}
     order by lists.position, cards.position`,
    where.params,
  );
  return rows.map((row) => ({
    cardId: row.id,
    workOrderNumber: row.work_order_number,
    invoiceNumber: row.invoice_number,
    customerName: row.customer_name,
    list: row.list_name,
    listKind: row.list_kind,
    archived: Number(row.archived) === 1,
    finishedSize: row.size,
    pieceIndex: optionalInt(row.piece_index),
    pieceCount: optionalInt(row.piece_count),
  }));
}

export async function getClients(): Promise<{ revision: string; clients: ClientEntry[] }> {
  const [rows, revisionRow, meta] = await Promise.all([
    all<{
      id: string;
      customer_name: string;
      phone: string;
      phone_cell: string;
      phone_home: string;
      phone_work: string;
      email: string;
      work_order_number: string | null;
      invoice_number: string | null;
      piece_index: number | null;
      piece_count: number | null;
      size: string;
      art_description: string;
      working_notes: string;
      due_date: string | null;
      created_at: string;
      updated_at: string;
      archived: number;
      origin: string | null;
      list_name: string;
    }>(
      `select cards.id, cards.customer_name, cards.phone, cards.phone_cell, cards.phone_home, cards.phone_work, cards.email, cards.work_order_number, cards.invoice_number,
              cards.piece_index, cards.piece_count, cards.size, cards.art_description, cards.working_notes,
              cards.due_date, cards.created_at, cards.updated_at, cards.archived, cards.origin, lists.name as list_name
       from cards join lists on lists.id = cards.list_id`,
    ),
    get<{ revision: string | null; n: number | bigint }>("select max(updated_at) as revision, count(*) as n from cards"),
    get<{ value: string }>("select value from meta where key = ?", ["board_revision"]),
  ]);
  const cards: ClientSourceCard[] = rows.map((row) => ({
    id: row.id,
    customerName: row.customer_name,
    phone: row.phone ?? "",
    phoneCell: row.phone_cell ?? "",
    phoneHome: row.phone_home ?? "",
    phoneWork: row.phone_work ?? "",
    email: row.email ?? "",
    workOrderNumber: row.work_order_number,
    invoiceNumber: row.invoice_number,
    pieceIndex: row.piece_index == null ? null : Number(row.piece_index),
    pieceCount: row.piece_count == null ? null : Number(row.piece_count),
    size: row.size ?? "",
    artDescription: row.art_description ?? "",
    workingNotes: row.working_notes ?? "",
    dueDate: row.due_date,
    createdAt: row.created_at ?? "",
    updatedAt: row.updated_at ?? "",
    listName: row.list_name,
    archived: Number(row.archived) === 1,
    historical: row.origin === TRELLO_ORIGIN,
  }));
  return {
    revision: `${revisionRow?.revision ?? ""}:${Number(revisionRow?.n ?? 0)}:${meta?.value ?? ""}`,
    clients: groupClients(cards),
  };
}
