import { useCallback, useEffect, useState } from "react";
import { PAGES } from "./pages";
import { moveShortcut, normalizeShortcuts, toggleShortcut } from "./shortcuts";

const KEY = "agentpulse.shortcuts";
const EVENT = "agentpulse-shortcuts";
const VALID: readonly string[] = PAGES.map((p) => p.id);

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    return normalizeShortcuts(raw === null ? null : JSON.parse(raw), VALID);
  } catch {
    return normalizeShortcuts(null, VALID);
  }
}

export function useShortcuts() {
  const [list, setList] = useState<string[]>(read);
  useEffect(() => {
    const sync = () => setList(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);
  const save = useCallback((next: string[]) => {
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { return; }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return {
    list,
    toggle: (id: string) => save(toggleShortcut(list, id, VALID)),
    move: (id: string, by: -1 | 1) => save(moveShortcut(list, id, by)),
    reset: () => save(normalizeShortcuts(null, VALID)),
  };
}
