"use client";

import { useEffect } from "react";
import { claimBoardLoadRetry } from "@/lib/load-retry";

export default function Error({
  reset,
  retry,
}: {
  error: Error;
  reset?: () => void;
  retry?: () => void;
}) {
  const again = retry ?? reset;
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) again?.();
    }
    window.addEventListener("pageshow", onPageShow);
    // A phone can reopen onto this page after a transient database failure.
    // Retry once. A second failure stays here so the page cannot loop.
    if (claimBoardLoadRetry()) again?.();
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [again]);

  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <div className="max-w-md text-center">
        <h1 className="text-3xl font-semibold leading-snug">The board didn’t load</h1>
        <p className="mt-2 text-base leading-relaxed text-muted-foreground">The shop data could not be read. Try again, and if it keeps failing, restart the app.</p>
        <button type="button" onClick={() => again?.()} className="mt-4 h-11 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
          Try again
        </button>
      </div>
    </div>
  );
}
