import type { SessionRow } from "./api";

const COLUMNS = ["started", "last_active", "project", "title", "provider", "model", "requests", "tokens", "cost", "tags"] as const;

/** Titles and project names are untrusted: quoted, and never allowed to start a spreadsheet formula. */
function cell(value: string | number) {
  const text = typeof value === "number" ? String(value) : value.replace(/^[=+\-@\t\r]/, "'$&");
  return `"${text.replace(/"/g, '""')}"`;
}

export function sessionsCsv(rows: SessionRow[]) {
  const lines = rows.map((r) =>
    COLUMNS.map((c) => cell(c === "tags" ? r.marks.tags.join("; ") : c === "cost" ? Number(r.cost.toFixed(4)) : r[c])).join(","),
  );
  return [COLUMNS.join(","), ...lines].join("\r\n");
}

/** BOM so Excel reads it as UTF-8. */
export function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ReportLine = { project: string; sessions: number; hours: number; requests: number; tokens: number; cost: number; credits: number; billable: number };

/** One line per project, then one per session. Text cells are quoted and can't start a formula. */
export function reportCsv(lines: ReportLine[], rows: SessionRow[], rate: number) {
  const head = ["project", "sessions", "active_hours", "requests", "tokens", "api_cost_usd", "copilot_credits", "billable"];
  const summary = lines.map((l) => [cell(l.project), l.sessions, l.hours.toFixed(2), l.requests, l.tokens, l.cost.toFixed(2), l.credits.toFixed(3), rate > 0 ? l.billable.toFixed(2) : ""].join(","));
  const detail = rows.map((r) => [cell(r.last_active), cell(r.project), cell(r.title), cell(r.provider), (r.active_secs / 3600).toFixed(2), r.requests, r.cost.toFixed(4)].join(","));
  return [head.join(","), ...summary, "", ["last_active", "project", "title", "agent", "active_hours", "requests", "api_cost_usd"].join(","), ...detail].join("\r\n");
}
