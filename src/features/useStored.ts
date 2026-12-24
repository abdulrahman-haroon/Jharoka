import { useCallback, useState } from "react";

/** A string kept in localStorage. Storage can be unavailable, so it falls back to plain state. */
export function useStored(key: string, fallback: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
  });
  const set = useCallback((next: string) => {
    setValue(next);
    try { localStorage.setItem(key, next); } catch { return; }
  }, [key]);
  return [value, set];
}
