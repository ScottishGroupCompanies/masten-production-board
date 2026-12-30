"use client";

import { useEffect, useState, type ReactNode } from "react";
import { loadCard } from "@/app/actions";
import { CardBackButton, CardDetailView } from "@/components/card-detail";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { BoardData, CardDetail } from "@/lib/board-types";

export function OrderingCardModal({
  cardId,
  board,
  canEdit,
  onClose,
  onOpenCard,
}: {
  cardId: string | null;
  board: BoardData;
  canEdit: boolean;
  onClose: () => void;
  onOpenCard: (id: string) => void;
}) {
  return (
    <Dialog open={Boolean(cardId)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="top-0 flex h-dvh max-h-dvh w-full max-w-none translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:top-2 sm:h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-1rem)] sm:w-[calc(100%-0.75rem)] sm:max-w-5xl sm:rounded-xl">
        {cardId ? (
          <LoadedOrderingCard
            key={`${cardId}:${board.revision}`}
            cardId={cardId}
            board={board}
            canEdit={canEdit}
            onClose={onClose}
            onOpenCard={onOpenCard}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function LoadedOrderingCard({
  cardId,
  board,
  canEdit,
  onClose,
  onOpenCard,
}: {
  cardId: string;
  board: BoardData;
  canEdit: boolean;
  onClose: () => void;
  onOpenCard: (id: string) => void;
}) {
  const [card, setCard] = useState<CardDetail | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadCard(cardId).then((detail) => {
      if (cancelled) return;
      if (!detail) setMissing(true);
      else setCard(detail);
    });
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  if (card) {
    return (
      <div className="min-h-0 flex-1 overflow-hidden">
        <CardDetailView
          card={card}
          board={board}
          canEdit={canEdit}
          onOpenCard={onOpenCard}
          onBackToBoard={onClose}
          backLabel="Back to ordering"
        />
      </div>
    );
  }

  return (
    <div className="p-6">
      <CardBackButton onBack={onClose} label="Back to ordering" />
      <p className="mt-4 text-sm text-muted-foreground">{missing ? "That card isn’t on the board." : "Loading card…"}</p>
    </div>
  );
}

export function OrderingCardLink({
  cardId,
  className,
  children,
  onOpenCard,
}: {
  cardId: string;
  className?: string;
  children: ReactNode;
  onOpenCard: (id: string) => void;
}) {
  return (
    <button type="button" className={className ?? "underline"} onClick={() => onOpenCard(cardId)}>
      {children}
    </button>
  );
}
