import { useCallback, useState } from "react";

const KEY = "agentpulse.reviewed";
const KEEP = 200;

function load(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function useReviewed(): [ReadonlySet<string>, (key: string) => void] {
  const [keys, setKeys] = useState<string[]>(load);
  const add = useCallback((key: string) => {
    setKeys((prev) => {
      if (prev.includes(key)) return prev;
      const next = [...prev, key].slice(-KEEP);
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { return next; }
      return next;
    });
  }, []);
  return [new Set(keys), add];
}
