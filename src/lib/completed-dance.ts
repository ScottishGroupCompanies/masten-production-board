export const DANCE_GIF_STORAGE_KEY = "masten-completed-dance";
export const DANCE_GIF_EVENT = "masten-card-completed";
export const DANCE_GIF_PREFERENCE_EVENT = "masten-completed-dance-preference";

export function readLocalDanceGifPreference(storage: Pick<Storage, "getItem"> | null, boardDefault: boolean): boolean {
  if (!storage) return boardDefault;
  const stored = storage.getItem(DANCE_GIF_STORAGE_KEY);
  if (stored === "0") return false;
  if (stored === "1") return true;
  return boardDefault;
}

export function writeLocalDanceGifPreference(storage: Pick<Storage, "setItem">, enabled: boolean): void {
  storage.setItem(DANCE_GIF_STORAGE_KEY, enabled ? "1" : "0");
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DANCE_GIF_PREFERENCE_EVENT));
}

export function subscribeLocalDanceGifPreference(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(DANCE_GIF_PREFERENCE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(DANCE_GIF_PREFERENCE_EVENT, onStoreChange);
  };
}

export function notifyCardCompleted(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DANCE_GIF_EVENT));
}
