"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  applyCardHistorySteps,
  browserHistory,
  cardBackHref,
  cardIdFromSearch,
  planBrowserBack,
  planInAppBack,
  planOpenCard,
} from "@/lib/card-navigation";
import type { CardDetail } from "@/lib/board-types";

/**
 * Keeps the open card and the address bar on the same entry.
 * The in-app control uses `router.replace("/")`, never `router.back()`.
 */
export function useBoardCardHistory(
  openCardId: string | null,
  setOpenCardId: (id: string | null) => void,
  setOpenCard: (card: CardDetail | null) => void,
) {
  const router = useRouter();
  const cardParam = useSearchParams().get("card");
  const openCardIdRef = useRef(openCardId);
  const seenParam = useRef<string | null>(cardParam);
  const suppressParamSync = useRef(false);

  useEffect(() => {
    openCardIdRef.current = openCardId;
  }, [openCardId]);

  useEffect(() => {
    if (!openCardId) return;
    if (window.location.pathname !== "/") return;
    const history = browserHistory();
    if (!history) return;
    const steps = planOpenCard({
      pathname: window.location.pathname,
      search: window.location.search,
      historyState: history.state,
      cardId: openCardId,
    });
    applyCardHistorySteps(history, steps);
  }, [openCardId]);

  useEffect(() => {
    function onPop() {
      const decision = planBrowserBack({
        pathname: window.location.pathname,
        search: window.location.search,
        openCardId: openCardIdRef.current,
      });
      if (decision.action === "leave") return;
      if (decision.action === "open-card") {
        seenParam.current = decision.cardId;
        if (decision.cardId !== openCardIdRef.current) setOpenCard(null);
        setOpenCardId(decision.cardId);
        return;
      }
      seenParam.current = null;
      setOpenCardId(null);
      setOpenCard(null);
      if (decision.action === "replace-board") {
        suppressParamSync.current = true;
        window.setTimeout(() => {
          router.replace(cardBackHref(), { scroll: false });
        }, 0);
      }
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [router, setOpenCard, setOpenCardId]);

  useEffect(() => {
    if (suppressParamSync.current) {
      seenParam.current = cardParam;
      if (!cardParam) suppressParamSync.current = false;
      if (!cardParam) {
        setOpenCardId(null);
        setOpenCard(null);
      }
      return;
    }
    if (cardParam === seenParam.current) {
      // The router can already know about a card after a refresh of this component.
      if (cardParam && !openCardIdRef.current && cardIdFromSearch(window.location.search) === cardParam) {
        setOpenCardId(cardParam);
      }
      return;
    }
    seenParam.current = cardParam;
    if (window.location.pathname !== "/") return;
    if (!cardParam) {
      setOpenCardId(null);
      setOpenCard(null);
      return;
    }
    if (cardParam !== openCardIdRef.current) setOpenCard(null);
    setOpenCardId(cardParam);
  }, [cardParam, setOpenCard, setOpenCardId]);

  return function returnToBoard() {
    setOpenCardId(null);
    setOpenCard(null);
    const steps = planInAppBack(window.location.pathname, window.location.search);
    if (steps.length === 0) return;
    router.replace(cardBackHref(), { scroll: false });
  };
}
