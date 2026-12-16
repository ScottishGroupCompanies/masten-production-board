const RETRY_KEY = "masten-board-load-retry";

export function clearBoardLoadRetry(): void {
  try {
    sessionStorage.removeItem(RETRY_KEY);
  } catch {
    // Private mode can block storage. The button still works.
  }
}

/** True the first time a load error should retry itself. Later failures stay visible. */
export function claimBoardLoadRetry(): boolean {
  try {
    if (sessionStorage.getItem(RETRY_KEY) === "1") return false;
    sessionStorage.setItem(RETRY_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
