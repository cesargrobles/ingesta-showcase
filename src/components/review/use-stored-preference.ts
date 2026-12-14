"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
};

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be blocked (private mode, policy); the default is used then.
    return null;
  }
}

/**
 * A layout preference kept in this browser (pane width, whether a list is
 * open). The server renders the default; the stored value takes over once the
 * page is live, without a hydration mismatch.
 */
export function useStoredPreference(key: string, fallback: number): [number, (value: number) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  /** What was chosen on this page, which holds even when the browser will not store it. */
  const [chosen, setChosen] = useState<number | null>(null);
  const parsed = stored === null ? Number.NaN : Number(stored);

  const set = useCallback(
    (value: number) => {
      setChosen(value);
      try {
        window.localStorage.setItem(key, String(value));
      } catch {
        // Kept for this visit only.
      }
    },
    [key],
  );
  return [chosen ?? (Number.isFinite(parsed) ? parsed : fallback), set];
}
