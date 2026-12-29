"use client";

import { useEffect, useState } from "react";
import { DANCE_GIF_EVENT, readLocalDanceGifPreference } from "@/lib/completed-dance";

const SHOW_MS = 3000;
const FADE_MS = 400;

export function CompletedDanceToast({ boardDefault }: { boardDefault: boolean }) {
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  const [playId, setPlayId] = useState(0);

  useEffect(() => {
    let hideTimer = 0;
    let fadeTimer = 0;
    const onCompleted = () => {
      const enabled = readLocalDanceGifPreference(window.localStorage, boardDefault);
      if (!enabled) return;
      window.clearTimeout(hideTimer);
      window.clearTimeout(fadeTimer);
      setPlayId((current) => current + 1);
      setFading(false);
      setVisible(true);
      fadeTimer = window.setTimeout(() => setFading(true), SHOW_MS);
      hideTimer = window.setTimeout(() => {
        setVisible(false);
        setFading(false);
      }, SHOW_MS + FADE_MS);
    };
    window.addEventListener(DANCE_GIF_EVENT, onCompleted);
    return () => {
      window.removeEventListener(DANCE_GIF_EVENT, onCompleted);
      window.clearTimeout(hideTimer);
      window.clearTimeout(fadeTimer);
    };
  }, [boardDefault]);

  if (!visible) return null;

  return (
    <div
      className="pointer-events-none fixed right-3 bottom-3 z-50 sm:right-4 sm:bottom-4"
      style={{ pointerEvents: "none", opacity: fading ? 0 : 1, transition: `opacity ${FADE_MS}ms ease-out` }}
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={playId}
        src="/completed-dance.png"
        alt=""
        width={134}
        height={187}
        className="h-[112px] w-auto drop-shadow-md sm:h-[140px]"
        onError={(event) => {
          const image = event.currentTarget;
          if (image.src.endsWith(".gif")) return;
          image.src = image.src.endsWith(".webp") ? "/completed-dance.gif" : "/completed-dance.webp";
        }}
      />
    </div>
  );
}
