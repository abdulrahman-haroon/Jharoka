import { useSyncExternalStore } from "react";
import type { Marks, SessionRow } from "../api";

let all: Record<string, Marks> = {};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const publish = (next: Record<string, Marks>) => {
  if (JSON.stringify(next) === JSON.stringify(all)) return;
  all = next;
  listeners.forEach((l) => l());
};

export const publishRows = (rows: SessionRow[]) => publish(Object.fromEntries(rows.filter((r) => r.marks.name || r.marks.pinned).map((r) => [r.id, r.marks])));
export const publishMarks = (id: string, marks: Marks) => publish({ ...all, [id]: marks });
export const useMarks = () => useSyncExternalStore(subscribe, () => all);
export const markedId = (marks: Record<string, Marks>, ids: (string | null | undefined)[]) => ids.find((id) => id && marks[id]) ?? ids.find(Boolean) ?? null;
