import type { TurnRow } from "../api";

export type Proof = { tone: "ok" | "bad" | "none"; text: string };

export function proof(row: Pick<TurnRow, "check" | "files">): Proof {
  const check = row.check;
  if (!check) return { tone: "none", text: row.files.length ? "Not checked" : "Nothing to check" };
  if (check.passed === null) return { tone: "none", text: `Ran ${check.label}, result unclear` };
  const text = `${check.label} ${check.passed ? "passed" : "failed"}${check.stale ? ", then edited again" : ""}`;
  return { tone: !check.passed ? "bad" : check.stale ? "none" : "ok", text };
}

export function changeTotals(files: TurnRow["files"]) {
  return files.reduce((sum, f) => ({ add: sum.add + f.add, del: sum.del + f.del }), { add: 0, del: 0 });
}

export function dayLabel(at: number, now = Date.now()) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const back = Math.round((day(now) - day(at)) / 86_400_000);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

export function byDay<T extends { at: number }>(rows: T[], now = Date.now()) {
  const days: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const day = dayLabel(row.at, now);
    if (days[days.length - 1]?.day !== day) days.push({ day, rows: [] });
    days[days.length - 1].rows.push(row);
  }
  return days;
}
