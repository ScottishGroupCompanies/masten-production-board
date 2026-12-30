"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  closestCorners,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy, type SortingStrategy } from "@dnd-kit/sortable";
import { Archive, ArrowUpDown, FileText, Lock, LockOpen, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { archiveCard, createCard, loadCard, moveCardTo, saveOrder } from "@/app/actions";
import { CardBackButton, CardDetailView } from "@/components/card-detail";
import { CompletedCounterSection } from "@/components/completed-counter-section";
import { CompletedDanceToast } from "@/components/completed-dance-toast";
import { formatDimensionDisplay } from "@/lib/dimension-display";
import { useBoardCardHistory } from "@/components/use-board-card-history";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { STOCK_STATUSES, TILE_MATERIALS, kindLabel, statusBucket, statusShort } from "@/data/board-schema";
import { COMPLETED_LIST_NAME } from "@/lib/board-lists";
import { notifyCardCompleted } from "@/lib/completed-dance";
import { applyOrder, indicatorIndex, openCards, orderAgrees, sameOrder, type MovePlan, type OrderGroup } from "@/lib/board-drag";
import {
  COLUMN_SORTS,
  columnSortLabel,
  columnSortShortLabel,
  isColumnSort,
  planMoveWithColumnSort,
  readColumnSorts,
  sortColumnCards,
  writeColumnSorts,
  type ColumnSort,
} from "@/lib/column-sort";
import { cardMatchesSearch, firstVisibleListId, type CardSearchFilters } from "@/lib/board-search";
import { isExactWorkOrderMatch, rankWorkOrderMatches } from "@/lib/search-rank";
import type { BoardCard, BoardData, CardDetail } from "@/lib/board-types";
import { frontMaterialLines } from "@/lib/stock";
import { mayBeStackedFrame } from "@/lib/stacked-frame";
import { metalHereLabel } from "@/lib/metal-frame";
import { StackedFrameWarning } from "@/components/stacked-frame-warning";
import { formatShopDate, initials } from "@/lib/format";
import { samePhoneNumber } from "@/lib/phones";

type Filters = CardSearchFilters;

const emptyFilters: Filters = { q: "", label: "", assignee: "", due: "", material: "", archived: false };

const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length > 0) {
    const cardHits = hits.filter((hit) => !String(hit.id).startsWith("list:"));
    if (cardHits.length > 0) {
      const ids = new Set(cardHits.map((hit) => hit.id));
      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((container) => ids.has(container.id)),
      });
    }
    return hits;
  }
  return closestCorners(args);
};

type DropPreview = { listId: string; index: number | null };

/** A sorted column keeps its painted order while a card is dragged. */
const holdColumnOrder: SortingStrategy = () => null;

function pointerFromEvent(event: { activatorEvent: Event; delta?: { x: number; y: number } }) {
  const activator = event.activatorEvent;
  if (!("clientX" in activator) || !("clientY" in activator)) return null;
  if (typeof activator.clientX !== "number" || typeof activator.clientY !== "number") return null;
  return {
    x: activator.clientX + (event.delta?.x ?? 0),
    y: activator.clientY + (event.delta?.y ?? 0),
  };
}

function cardMidpoint(id: string) {
  if (typeof document === "undefined") return null;
  const element = document.querySelector(`[data-card-id="${CSS.escape(id)}"]`);
  if (!(element instanceof HTMLElement)) return null;
  const rect = element.getBoundingClientRect();
  if (rect.height <= 0) return null;
  return rect.top + rect.height / 2;
}

function targetUnderPointer(x: number, y: number) {
  const elements = document.elementsFromPoint(x, y);
  for (const element of elements) {
    if (!(element instanceof Element)) continue;
    const card = element.closest("[data-card-id]");
    if (card instanceof HTMLElement) {
      const id = card.dataset.cardId;
      if (id) return id;
    }
    const list = element.closest("[data-list-id]");
    if (list instanceof HTMLElement && list.dataset.listId) return `list:${list.dataset.listId}`;
  }
  return "";
}

function previewFor(
  cards: BoardCard[],
  activeId: string,
  overId: string,
  pointerY: number | null,
  sortFor: (listId: string) => ColumnSort,
): (DropPreview & { plan: MovePlan }) | null {
  if (!overId) return null;
  const plan = planMoveWithColumnSort({ cards, activeId, overId, pointerY, midY: cardMidpoint, sortFor });
  if (!plan) return null;
  if (sortFor(plan.destListId) !== "manual") return { listId: plan.destListId, index: null, plan };
  const rendered = openCards(cards, plan.destListId).map((card) => card.id);
  return { listId: plan.destListId, index: indicatorIndex(rendered, activeId, plan.index), plan };
}

export function BoardView({
  data,
  userId,
  canEdit,
  initialCardId = null,
}: {
  data: BoardData;
  userId: string;
  canEdit: boolean;
  initialCardId?: string | null;
}) {
  const router = useRouter();
  const [cards, setCards] = useState(data.cards);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const [draftList, setDraftList] = useState<BoardData["lists"][number] | null>(null);
  const [dragLocked, setDragLocked] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(`masten-drag-lock:${userId}`) === "1";
  });
  const [sorts, setSorts] = useState<Record<string, ColumnSort>>(() =>
    readColumnSorts(typeof window === "undefined" ? null : window.localStorage),
  );
  const [openCardId, setOpenCardId] = useState<string | null>(initialCardId);
  const [openCard, setOpenCard] = useState<CardDetail | null>(null);
  const [cardMissing, setCardMissing] = useState(false);
  const returnToHistory = useBoardCardHistory(openCardId, setOpenCardId, setOpenCard);
  const revisionSeen = useRef(data.revision);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const savesInFlight = useRef(0);
  const dragEpoch = useRef(0);
  const expectedOrder = useRef<OrderGroup[] | null>(null);

  useEffect(() => {
    if (savesInFlight.current > 0) return;
    if (expectedOrder.current && !orderAgrees(data.cards, expectedOrder.current)) return;
    expectedOrder.current = null;
    setCards(data.cards);
  }, [data.cards]);
  const filtered = filters.q || filters.label || filters.assignee || filters.due || filters.material || filters.archived;
  const visible = useMemo(() => cards.filter((card) => cardMatchesSearch(card, filters, data.today)), [cards, filters, data.today]);
  const revealListId = useMemo(() => {
    if (!filters.q.trim()) return null;
    return firstVisibleListId(data.lists.map((list) => list.id), visible);
  }, [filters.q, data.lists, visible]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
  );
  const active = cards.find((card) => card.id === activeId) ?? null;

  useEffect(() => {
    if (!openCardId) return;
    let cancel = false;
    void loadCard(openCardId).then((card) => {
      if (cancel) return;
      setOpenCard(card);
      setCardMissing(!card);
    });
    return () => {
      cancel = true;
    };
  }, [openCardId, data.revision]);

  useEffect(() => {
    revisionSeen.current = data.revision;
  }, [data.revision]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || activeId || savesInFlight.current > 0) return;
      void fetch("/api/board/revision", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { revision?: string } | null) => {
          if (!body?.revision || body.revision === revisionSeen.current) return;
          revisionSeen.current = body.revision;
          router.refresh();
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeId, router]);

  function toggleDragLock() {
    const next = !dragLocked;
    setDragLocked(next);
    window.localStorage.setItem(`masten-drag-lock:${userId}`, next ? "1" : "0");
  }

  const sortFor = useCallback((listId: string): ColumnSort => sorts[listId] ?? "manual", [sorts]);

  function chooseSort(listId: string, sort: ColumnSort) {
    setSorts((current) => {
      const next = { ...current };
      if (sort === "manual") delete next[listId];
      else next[listId] = sort;
      writeColumnSorts(window.localStorage, next);
      return next;
    });
  }

  function showCard(id: string) {
    setCardMissing(false);
    setOpenCardId(id);
    setOpenCard((current) => (current?.id === id ? current : null));
  }

  function returnToBoard() {
    setCardMissing(false);
    returnToHistory();
  }

  useEffect(() => {
    if (!revealListId || !boardRef.current) return;
    const column = boardRef.current.querySelector(`[data-list-id="${CSS.escape(revealListId)}"]`);
    if (!(column instanceof HTMLElement)) return;
    column.scrollIntoView({ inline: "start", block: "nearest", behavior: "smooth" });
  }, [revealListId]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    let frame = 0;
    const tick = () => {
      const board = boardRef.current;
      const pointer = pointerRef.current;
      if (board && pointer) {
        scrollBoard(board, pointer.x);
        scrollColumn(pointer.x, pointer.y);
        const overId = targetUnderPointer(pointer.x, pointer.y);
        const next = previewFor(cards, activeId, overId, pointer.y, sortFor);
        setPreview((current) => (current?.listId === next?.listId && current?.index === next?.index ? current : next));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [activeId, cards, sortFor]);

  function onDragStart(event: DragStartEvent) {
    suppressClick.current = true;
    setActiveId(String(event.active.id));
  }

  function finishDrag(event: DragEndEvent) {
    const activeCardId = String(event.active.id);
    const pointer = pointerRef.current ?? pointerFromEvent(event);
    setActiveId(null);
    setPreview(null);
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    if (filtered) return;
    const overId = (pointer && targetUnderPointer(pointer.x, pointer.y)) || (event.over ? String(event.over.id) : "");
    const plan = planMoveWithColumnSort({
      cards,
      activeId: activeCardId,
      overId,
      pointerY: pointer?.y ?? null,
      midY: cardMidpoint,
      sortFor,
    });
    if (!plan || sameOrder(cards, plan.groups)) return;
    const snapshot = cards;
    const completedListId = data.lists.find((item) => item.name === COMPLETED_LIST_NAME)?.id ?? "";
    const movedIntoCompleted = snapshot.some((card) => {
      if (card.listId === completedListId) return false;
      return plan.groups.some((group) => group.listId === completedListId && group.cardIds.includes(card.id));
    });
    const epoch = ++dragEpoch.current;
    expectedOrder.current = plan.groups;
    setCards(applyOrder(cards, plan.groups));
    savesInFlight.current += 1;
    startTransition(async () => {
      const result = await saveOrder(plan.groups);
      savesInFlight.current -= 1;
      if (!result.ok) {
        if (dragEpoch.current === epoch) {
          expectedOrder.current = null;
          setCards(snapshot);
        }
        toast.error(result.error);
      } else if (movedIntoCompleted) {
        notifyCardCompleted();
      }
      if (savesInFlight.current === 0) router.refresh();
    });
  }

  return (
    <div className="flex h-full flex-col">
      <FilterBar
        data={data}
        filters={filters}
        setFilters={setFilters}
        count={visible.length}
        total={cards.filter((card) => !card.archived).length}
        filtered={Boolean(filtered)}
        dragLocked={dragLocked}
        canEdit={canEdit}
        onToggleDragLock={toggleDragLock}
      />
      <CompletedCounterSection counter={data.completedCounter} canEdit={canEdit} />
      <CompletedDanceToast boardDefault={data.completedCounter.danceGifEnabled} />
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        autoScroll={false}
        onDragStart={onDragStart}
        onDragEnd={finishDrag}
        onDragCancel={() => {
          setActiveId(null);
          setPreview(null);
          window.setTimeout(() => {
            suppressClick.current = false;
          }, 0);
        }}
      >
        <div ref={boardRef} data-board-scroll="true" className="flex min-h-0 flex-1 touch-pan-x gap-3 overflow-x-auto overscroll-x-contain px-3 py-3 sm:px-4">
          {data.lists.map((list) => {
            const columnSort = sortFor(list.id);
            // Search ranking is view-only. Stored positions and list assignments stay as they are.
            const columnCards = rankWorkOrderMatches(
              sortColumnCards(
                visible.filter((card) => card.listId === list.id),
                columnSort,
              ),
              filters.q,
            );
            const openCount = cards.filter((card) => card.listId === list.id && !card.archived).length;
            const archivedCount = cards.filter((card) => card.listId === list.id && card.archived).length;
            return (
              <Column
                key={list.id}
                list={list}
                cards={columnCards}
                searchQuery={filters.q}
                sort={columnSort}
                onSort={(sort) => chooseSort(list.id, sort)}
                openCount={openCount}
                archivedCount={archivedCount}
                dragEnabled={canEdit && !filtered && !dragLocked}
                dropIndex={preview?.listId === list.id ? (preview.index ?? -1) : null}
                suppressClick={suppressClick}
                completedListId={data.lists.find((item) => item.name === COMPLETED_LIST_NAME)?.id ?? ""}
                onOpen={showCard}
                onComplete={
                  canEdit
                    ? (card) => {
                        startTransition(async () => {
                          const result = await moveCardTo(card.id, COMPLETED_LIST_NAME);
                          if (!result.ok) toast.error(result.error);
                          else {
                            const listId = data.lists.find((item) => item.name === COMPLETED_LIST_NAME)?.id;
                            if (listId) setCards((current) => current.map((item) => (item.id === card.id ? { ...item, listId } : item)));
                            notifyCardCompleted();
                          }
                          router.refresh();
                        });
                      }
                    : undefined
                }
                onAdd={canEdit ? () => setDraftList(list) : undefined}
                onArchive={
                  canEdit
                    ? (card) => {
                        startTransition(async () => {
                          const result = await archiveCard(card.id, !card.archived);
                          if (!result.ok) toast.error(result.error);
                          else setCards((current) => current.map((item) => (item.id === card.id ? { ...item, archived: !card.archived } : item)));
                          router.refresh();
                        });
                      }
                    : undefined
                }
              />
            );
          })}
        </div>
        <DragOverlay dropAnimation={null} zIndex={40} className="pointer-events-none" style={{ pointerEvents: "none" }}>
          {active ? <CardFace card={active} overlay /> : null}
        </DragOverlay>
      </DndContext>
      {pending ? <p className="sr-only">Saving</p> : null}
      <Dialog open={Boolean(openCardId)} onOpenChange={(open) => { if (!open) returnToBoard(); }}>
        <DialogContent className="top-2 flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100%-0.75rem)] max-w-5xl translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
          {openCard ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <CardDetailView card={openCard} board={data} canEdit={canEdit} onOpenCard={showCard} onBackToBoard={returnToBoard} />
            </div>
          ) : (
            <div className="p-6">
              <CardBackButton onBack={returnToBoard} />
              <p className="mt-4 text-sm text-muted-foreground">{cardMissing ? "That card isn’t on the board." : "Loading card…"}</p>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <NewCardDialog
        list={draftList}
        onClose={() => setDraftList(null)}
        onCreated={(id) => {
          setDraftList(null);
          showCard(id);
          router.refresh();
        }}
      />
    </div>
  );
}

function FilterBar({
  data,
  filters,
  setFilters,
  count,
  total,
  filtered,
  dragLocked,
  canEdit,
  onToggleDragLock,
}: {
  data: BoardData;
  filters: Filters;
  setFilters: (filters: Filters) => void;
  count: number;
  total: number;
  filtered: boolean;
  dragLocked: boolean;
  canEdit: boolean;
  onToggleDragLock: () => void;
}) {
  return (
    <div className="shrink-0 border-b bg-[#f7f3ea] px-3 py-2 sm:px-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:min-w-[220px] sm:flex-1">
          <Search className="pointer-events-none absolute top-3 left-2.5 size-4 text-muted-foreground dark:text-zinc-600" />
          <Input
            value={filters.q}
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            placeholder="Customer, W.O., invoice, material"
            className="h-11 min-h-11 border-[#948b7c] bg-white pl-8 text-foreground placeholder:text-muted-foreground dark:border-[#948b7c] dark:bg-white dark:text-zinc-900 dark:placeholder:text-zinc-600"
            aria-label="Search cards"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-0.5 sm:contents">
        <FilterSelect label="Label" value={filters.label} onChange={(label) => setFilters({ ...filters, label })} options={[{ value: "", label: "Any label" }, ...data.labels.map((label) => ({ value: label.id, label: label.name }))]} />
        <FilterSelect label="Assignee" value={filters.assignee} onChange={(assignee) => setFilters({ ...filters, assignee })} options={[{ value: "", label: "Anyone" }, { value: "none", label: "Unassigned" }, ...data.users.map((user) => ({ value: user.id, label: user.name }))]} />
        <FilterSelect label="Due" value={filters.due} onChange={(due) => setFilters({ ...filters, due })} options={[{ value: "", label: "Any due date" }, { value: "overdue", label: "Overdue" }, { value: "week", label: "Due in 7 days" }, { value: "none", label: "No due date" }]} />
        <FilterSelect label="Materials" value={filters.material} onChange={(material) => setFilters({ ...filters, material })} options={[{ value: "", label: "Any material status" }, ...STOCK_STATUSES.map((status) => ({ value: status.id, label: status.label }))]} />
        {canEdit ? (
          <Button type="button" variant={dragLocked ? "default" : "outline"} className="h-11 shrink-0" onClick={onToggleDragLock} aria-pressed={dragLocked}>
            {dragLocked ? <Lock /> : <LockOpen />}
            {dragLocked ? "Unlock dragging" : "Lock dragging"}
          </Button>
        ) : (
          <p className="flex h-11 shrink-0 items-center text-sm text-zinc-600">View only</p>
        )}
        <Label className="flex h-11 shrink-0 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm font-normal">
          <Switch checked={filters.archived} onCheckedChange={(archived) => setFilters({ ...filters, archived })} />
          Archived
        </Label>
        {filtered ? (
          <Button variant="ghost" className="h-11 shrink-0" onClick={() => setFilters(emptyFilters)}>
            Clear
          </Button>
        ) : null}
        </div>
        <p className="text-sm text-muted-foreground sm:ml-auto">
          {count} shown · {total} open
          {!canEdit ? " · view only" : filtered || dragLocked ? " · drag paused" : ""}
        </p>
      </div>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-11 min-h-11 max-w-[11rem] shrink-0 rounded-lg border bg-card px-2 text-base sm:max-w-[180px]"
    >
      {options.map((option) => (
        <option key={option.value || "any"} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function scrollBoard(board: HTMLElement, pointerX: number) {
  const rect = board.getBoundingClientRect();
  const edge = 112;
  const maxSpeed = 8;
  const leftGap = pointerX - rect.left;
  const rightGap = rect.right - pointerX;
  if (leftGap < edge) {
    const speed = Math.round(maxSpeed * (1 - Math.max(leftGap, 0) / edge) ** 2);
    if (speed) board.scrollLeft -= speed;
  } else if (rightGap < edge) {
    const speed = Math.round(maxSpeed * (1 - Math.max(rightGap, 0) / edge) ** 2);
    if (speed) board.scrollLeft += speed;
  }
}

function scrollColumn(pointerX: number, pointerY: number) {
  const hit = document.elementFromPoint(pointerX, pointerY);
  const column = hit?.closest("[data-column-scroll]");
  if (!(column instanceof HTMLElement)) return;
  const rect = column.getBoundingClientRect();
  const edge = 72;
  const maxSpeed = 16;
  const topGap = pointerY - rect.top;
  const bottomGap = rect.bottom - pointerY;
  if (topGap < edge) {
    const speed = Math.round(maxSpeed * (1 - Math.max(topGap, 0) / edge) ** 2);
    if (speed) column.scrollTop -= speed;
  } else if (bottomGap < edge) {
    const speed = Math.round(maxSpeed * (1 - Math.max(bottomGap, 0) / edge) ** 2);
    if (speed) column.scrollTop += speed;
  }
}

function Column({
  list,
  cards,
  searchQuery,
  sort,
  onSort,
  openCount,
  archivedCount,
  dragEnabled,
  dropIndex,
  suppressClick,
  completedListId,
  onOpen,
  onComplete,
  onAdd,
  onArchive,
}: {
  list: BoardData["lists"][number];
  cards: BoardCard[];
  searchQuery: string;
  sort: ColumnSort;
  onSort: (sort: ColumnSort) => void;
  openCount: number;
  archivedCount: number;
  dragEnabled: boolean;
  dropIndex: number | null;
  suppressClick: RefObject<boolean>;
  completedListId: string;
  onOpen: (id: string) => void;
  onComplete?: (card: BoardCard) => void;
  onAdd?: () => void;
  onArchive?: (card: BoardCard) => void;
}) {
  const { setNodeRef } = useDroppable({ id: `list:${list.id}`, disabled: !dragEnabled, data: { type: "list", listId: list.id } });
  const targeted = dropIndex != null;
  const sortLabel = columnSortShortLabel(sort);
  return (
    <section
      ref={setNodeRef}
      data-list-id={list.id}
      data-column-sort={sort}
      className={`flex h-full w-[min(292px,calc(100vw-4.5rem))] shrink-0 flex-col rounded-xl ${targeted ? "bg-[#d9d0c2] ring-2 ring-[#1c2b26]" : "bg-[#e7e1d6]"}`}
    >
      <header className="flex items-start gap-2 px-3 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-snug font-semibold">{list.name}</h2>
          <p className="text-sm leading-snug text-zinc-600">
            {openCount} {openCount === 1 ? "card" : "cards"}
            {archivedCount ? ` · ${archivedCount} archived` : ""}
          </p>
          {sortLabel ? <p className="text-xs font-medium leading-snug text-[#1c2b26]">{sortLabel}</p> : null}
        </div>
        <div className="flex shrink-0 items-center">
          <ListSortMenu listName={list.name} sort={sort} onSort={onSort} />
          {onAdd ? (
            <Button variant="ghost" size="icon-sm" aria-label={`Add a card to ${list.name}`} onClick={onAdd}>
              <Plus />
            </Button>
          ) : null}
        </div>
      </header>
      <div data-column-scroll="true" className="min-h-16 flex-1 touch-pan-y space-y-2 overflow-y-auto overscroll-y-contain px-2 pb-3">
        <SortableContext items={cards.map((card) => card.id)} strategy={sort === "manual" ? verticalListSortingStrategy : holdColumnOrder}>
          {cards.map((card, index) => (
            <Fragment key={card.id}>
              {dropIndex === index ? <DropLine /> : null}
              <SortableCard card={card} exactMatch={isExactWorkOrderMatch(card.workOrderNumber, searchQuery)} dragEnabled={dragEnabled} suppressClick={suppressClick} completed={card.listId === completedListId} onOpen={onOpen} onComplete={onComplete ? () => onComplete(card) : undefined} onArchive={onArchive ? () => onArchive(card) : undefined} />
            </Fragment>
          ))}
        </SortableContext>
        {dropIndex === cards.length ? <DropLine /> : null}
        {cards.length === 0 ? <p className="px-1 py-6 text-center text-sm text-zinc-600">{dragEnabled ? "Nothing here" : "No match"}</p> : null}
      </div>
    </section>
  );
}

function ListSortMenu({ listName, sort, onSort }: { listName: string; sort: ColumnSort; onSort: (sort: ColumnSort) => void }) {
  const active = sort !== "manual";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Sort ${listName}, ${columnSortLabel(sort)}`}
        className={buttonVariants({
          variant: "ghost",
          size: "icon-sm",
          className: active ? "text-[#1c2b26]" : undefined,
        })}
      >
        <span className="relative">
          <ArrowUpDown />
          {active ? <span aria-hidden className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-[#1c2b26]" /> : null}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72! min-w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Sort list</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={sort}
            onValueChange={(value) => {
              if (isColumnSort(value)) onSort(value);
            }}
          >
            {COLUMN_SORTS.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id} closeOnClick className="min-h-9 py-2">
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DropLine() {
  return <div className="h-1.5 rounded-full bg-[#1c2b26]" aria-hidden />;
}

function SortableCard({
  card,
  exactMatch,
  dragEnabled,
  suppressClick,
  completed,
  onOpen,
  onComplete,
  onArchive,
}: {
  card: BoardCard;
  exactMatch: boolean;
  dragEnabled: boolean;
  suppressClick: RefObject<boolean>;
  completed: boolean;
  onOpen: (id: string) => void;
  onComplete?: () => void;
  onArchive?: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({
    id: card.id,
    disabled: !dragEnabled,
    data: { type: "card", listId: card.listId },
    animateLayoutChanges: () => false,
  });
  return (
    <div
      ref={setNodeRef}
      data-card-id={card.id}
      data-exact-match={exactMatch ? "true" : undefined}
      className={[
        isDragging ? "pointer-events-none opacity-40" : dragEnabled ? "cursor-grab active:cursor-grabbing" : "",
        exactMatch ? "rounded-lg ring-2 ring-[#1c2b26]" : "",
      ].filter(Boolean).join(" ") || undefined}
      {...attributes}
      {...(dragEnabled ? listeners : {})}
      onClick={(event) => {
        if (suppressClick.current) return;
        const target = event.target;
        if (!(target instanceof Element) || target.closest("a, button")) return;
        onOpen(card.id);
      }}
    >
      <CardFace card={card} exactMatch={exactMatch} completed={completed} suppressClick={suppressClick} onOpen={() => onOpen(card.id)} onComplete={onComplete} onArchive={onArchive} />
    </div>
  );
}

function CardFace({
  card,
  exactMatch = false,
  completed = false,
  onOpen,
  onComplete,
  onArchive,
  overlay = false,
}: {
  card: BoardCard;
  exactMatch?: boolean;
  completed?: boolean;
  suppressClick?: RefObject<boolean>;
  onOpen?: () => void;
  onComplete?: () => void;
  onArchive?: () => void;
  overlay?: boolean;
}) {
  const created = card.createdAt ? formatShopDate(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(new Date(card.createdAt))) : "";
  return (
    <article
      className={`overflow-hidden rounded-lg border bg-card shadow-sm select-none ${overlay ? "w-[276px] rotate-1 shadow-2xl ring-2 ring-[#1c2b26]/20" : ""} ${card.archived ? "opacity-70" : ""}`}
    >
      {card.coverAttachmentId && !overlay ? (
        <div className="flex h-44 items-center justify-center bg-[#ece7dc] sm:h-52">
          {/* Full piece, letterboxed. A short cover crop made similar orders look the same. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/attachments/${card.coverAttachmentId}`} alt="" className="max-h-full max-w-full object-contain" />
        </div>
      ) : null}
      <div className="p-2.5">
      <div className="flex items-start gap-2">
        {overlay || !onComplete ? null : (
          <button
            type="button"
            aria-label={completed ? `${card.customerName} is in Completed` : `Move ${card.customerName} to Completed`}
            aria-pressed={completed}
            className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border-2 ${completed ? "border-emerald-700 bg-emerald-700 text-white" : "border-zinc-400 bg-white"}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (!completed) onComplete?.();
            }}
          >
            {completed ? <span className="text-[10px] leading-none">✓</span> : null}
          </button>
        )}
        <div className="min-w-0 flex-1">
          {overlay || !onOpen ? (
            <p className="text-left text-sm leading-snug font-semibold">{card.customerName}</p>
          ) : (
            <button type="button" onClick={onOpen} className="block w-full text-left text-sm leading-snug font-semibold">
              {card.customerName}
            </button>
          )}
          <p className="text-xs leading-snug text-zinc-600">{tileSubtitle(card)}</p>
          {labeledPhoneParts(card).length ? (
            <p className="text-xs leading-snug text-zinc-600">
              {labeledPhoneParts(card).map((part) => (
                <span key={part} className="mr-2 inline-block whitespace-nowrap">{part}</span>
              ))}
            </p>
          ) : null}
          {card.email ? <a href={`mailto:${card.email}`} className="block truncate text-xs text-sky-800 underline" onPointerDown={(event) => event.stopPropagation()}>{card.email}</a> : null}
          {created ? <p className="text-[11px] leading-snug text-zinc-400">Added {created}</p> : null}
          {card.lifesaverNote ? <p className="text-[11px] leading-snug text-zinc-500">{card.lifesaverNote}</p> : null}
        </div>
      </div>
      {card.labels.length ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {card.labels.slice(0, 3).map((label) => (
            <span key={label.id} className="rounded-full border px-2 py-0.5 text-[11px] font-medium" style={{ borderColor: label.color, backgroundColor: `${label.color}22` }}>
              {label.name}
            </span>
          ))}
        </div>
      ) : null}
      <ul className="mt-2 grid grid-cols-1 gap-0.5">
        {frontMaterialLines(card.materials).map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-2 text-[11px] leading-tight">
            <span className="min-w-0 truncate text-zinc-500">
              {faceKindLabel(line.kind)} <span className="font-medium text-zinc-800">{line.itemCode}</span>
            </span>
            <span className={`shrink-0 font-medium ${statusTone(line.stockStatus)}`}>{metalHereLabel(line.stockStatus, line.metal) ?? statusShort(line.stockStatus)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {mayBeStackedFrame(card.materials) ? <StackedFrameWarning compact /> : null}
        {exactMatch ? (
          <span className="rounded-full bg-[#1c2b26] px-2 py-0.5 text-[11px] font-semibold text-white">
            Exact match
          </span>
        ) : null}
        {card.dueDate ? (
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${card.overdue ? "bg-red-700 text-white" : "bg-amber-100 text-amber-950"}`}>
            {card.overdue ? "Overdue" : "Due"} {formatShopDate(card.dueDate)}
          </span>
        ) : null}
        {card.hasPdf ? (
          <span title="Order PDF attached" className="inline-flex items-center gap-1 rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-white">
            <FileText className="size-3" aria-hidden />
            PDF
          </span>
        ) : null}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex -space-x-1">
          {card.assignees.map((person) => (
            <span key={person.id} title={person.name} className="grid size-7 place-items-center rounded-full border border-zinc-300 bg-white text-xs font-semibold text-zinc-800">
              {initials(person.name)}
            </span>
          ))}
        </div>
        {onArchive ? (
          <button type="button" aria-label={card.archived ? "Unarchive card" : "Archive card"} className="grid size-10 place-items-center rounded text-muted-foreground hover:bg-muted" onPointerDown={(event) => event.stopPropagation()} onClick={onArchive}>
            <Archive className="size-4" />
          </button>
        ) : null}
      </div>
      </div>
    </article>
  );
}

function tileSubtitle(card: BoardCard): ReactNode {
  if (!card.workOrderNumber) return card.phone ? <span className="whitespace-nowrap">{card.phone}</span> : "";
  const bits = [
    `W.O. ${card.workOrderNumber}`,
    card.invoiceNumber ? `Inv.# ${card.invoiceNumber}` : "",
    card.pieceCount && card.pieceCount > 1 ? `(${card.pieceIndex || 1}/${card.pieceCount})` : "",
    formatDimensionDisplay(card.size),
  ].filter(Boolean);
  return (
    <>
      {bits.join(" ")}
      {card.phone ? <> <span className="whitespace-nowrap">{card.phone}</span></> : null}
    </>
  );
}

function labeledPhoneParts(card: BoardCard): string[] {
  return [
    ["Cell", card.phoneCell],
    ["Home", card.phoneHome],
    ["Work", card.phoneWork],
  ]
    .filter((entry): entry is [string, string] => Boolean(entry[1]) && !samePhoneNumber(entry[1], card.phone))
    .map(([label, number]) => `${label} ${number}`);
}

function faceKindLabel(kind: string) {
  return TILE_MATERIALS.find((item) => item.kind === kind)?.label ?? kindLabel(kind);
}

function statusTone(status: string) {
  const bucket = statusBucket(status);
  if (bucket === "in_house") return "text-emerald-800";
  if (bucket === "on_order") return "text-sky-800";
  if (bucket === "to_order") return "text-red-800";
  if (bucket === "discontinued") return "text-orange-800";
  return "text-amber-900";
}

function NewCardDialog({ list, onClose, onCreated }: { list: BoardData["lists"][number] | null; onClose: () => void; onCreated: (id: string) => void }) {
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open={Boolean(list)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New card in {list?.name}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!list) return;
            const data = new FormData(event.currentTarget);
            const workOrder = String(data.get("workOrder") ?? "").trim();
            startTransition(async () => {
              const result = await createCard({
                listId: list.id,
                customerName: String(data.get("customer") ?? ""),
                phoneCell: String(data.get("phoneCell") ?? ""),
                phoneHome: String(data.get("phoneHome") ?? ""),
                phoneWork: String(data.get("phoneWork") ?? ""),
                workOrderNumber: workOrder || null,
                invoiceNumber: String(data.get("invoice") ?? ""),
                pieceIndex: Number(data.get("piece") || 1),
                pieceCount: Number(data.get("of") || 1),
                size: String(data.get("size") ?? ""),
                dueDate: String(data.get("due") ?? "") || null,
                ensureDefaults: list.kind === "production",
              });
              if (!result.ok || !result.id) toast.error(result.ok ? "The card could not be created." : result.error);
              else onCreated(result.id);
            });
          }}
        >
          <Field name="customer" label="Customer" required className="sm:col-span-2" />
          <Field name="phoneCell" label="Cell" className="sm:col-span-2" />
          <Field name="phoneHome" label="Home" />
          <Field name="phoneWork" label="Work" />
          <Field name="size" label="Size" placeholder="16x20" />
          <Field name="workOrder" label="W.O. #" />
          <Field name="invoice" label="Invoice #" />
          <Field name="piece" label="Piece" defaultValue="1" />
          <Field name="of" label="of" defaultValue="1" />
          <div className="space-y-1.5">
            <Label htmlFor="due">Due date</Label>
            <Input id="due" name="due" type="date" className="h-11 min-h-11 w-full min-w-0 max-w-full" />
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Create card"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ name, label, required, className, placeholder, defaultValue }: { name: string; label: string; required?: boolean; className?: string; placeholder?: string; defaultValue?: string }) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} required={required} placeholder={placeholder} defaultValue={defaultValue} className="min-h-10" />
    </div>
  );
}
