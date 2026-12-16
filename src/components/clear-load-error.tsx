"use client";

import { useEffect } from "react";
import { clearBoardLoadRetry } from "@/lib/load-retry";

/** A successful page means the next transient failure may retry once. */
export function ClearLoadError() {
  useEffect(() => {
    clearBoardLoadRetry();
  }, []);
  return null;
}
