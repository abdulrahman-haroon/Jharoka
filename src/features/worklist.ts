import type { AgentTask, Approval, DayActivity, Provider, Session, SessionRow, Span } from "../api";
import { moonsOf, reviewQueue } from "./workspace.ts";

export type Source = { kind: "task"; task: AgentTask } | { kind: "session"; session: Session } | { kind: "approval"; approval: Approval };

export type Item = {
  id: string;
  project: string;
  title: string;
  provider: Provider;
  since: number;
  session: string | null;
  cost: number | null;
  big: boolean;
  source: Source;
};

export type Section = "need" | "review" | "work" | "earlier";
export type Worklist = Record<Section, Item[]>;

export type Entry = { item: Item; section: Section };
export type Pick = { id: string; section: Section };

type Input = { tasks: AgentTask[]; sessions: Session[]; approvals: Approval[]; unchecked: string[]; days: DayActivity };

const HOUR_MS = 3600 * 1000;
const MIN_WIDTH_PCT = 1.5;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function approvalItem(a: Approval, sessions: Session[], now: number): Item {
  const session = sessions.find((s) => same(s.project, a.project) && s.title === a.session_title);
  return {
    id: `approval:${a.request_id}`,
    project: a.project,
    title: a.session_title,
    provider: "claude",
    since: now,
    session: session?.id ?? null,
    cost: session?.cost ?? null,
    big: false,
    source: { kind: "approval", approval: a },
  };
}

export function worklist({ tasks, sessions, approvals, unchecked, days }: Input, reviewed: ReadonlySet<string>, now = Date.now()): Worklist {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const toReview = new Set([...reviewQueue(tasks, reviewed).map((t) => `task:${t.id}`), ...unchecked.map((id) => `session:${id}`)]);
  const sources = new Map<string, Source>([
    ...tasks.map((task): [string, Source] => [`task:${task.id}`, { kind: "task", task }]),
    ...sessions.map((session): [string, Source] => [`session:${session.id}`, { kind: "session", session }]),
  ]);
  const out: Worklist = { need: [], review: [], work: [], earlier: [] };
  for (const m of moonsOf(tasks, sessions, now, reviewed)) {
    const source = sources.get(m.id);
    if (!source) continue;
    const item: Item = {
      id: m.id,
      project: m.project,
      title: m.title,
      provider: m.provider,
      since: m.since,
      session: source.kind === "task" ? source.task.session_id : m.session,
      cost: m.cost || null,
      big: m.big,
      source,
    };
    if (m.lane === "need") {
      const shownAsApproval = source.kind === "session" && approvals.some((a) => same(a.project, m.project));
      if (!shownAsApproval) out.need.push(item);
    } else if (m.lane === "work") out.work.push(item);
    else if (toReview.has(m.id)) out.review.push(item);
    else if (m.since >= midnight) out.earlier.push(item);
  }
  const at = (item: Item) => lastActive(item, days) ?? item.since;
  out.need.sort((a, b) => at(a) - at(b));
  out.need.unshift(...approvals.map((a) => approvalItem(a, sessions, now)));
  out.review.sort((a, b) => at(b) - at(a));
  out.work.sort((a, b) => a.since - b.since);
  out.earlier.sort((a, b) => at(b) - at(a));
  return out;
}

const waitsForYou = (section: Section) => section === "need" || section === "review";

/** The entry to show: your pick until you have dealt with it, then the next one that waits for you. */
export function selected(entries: Entry[], pick: Pick | null): Entry | undefined {
  const found = entries.find((e) => e.item.id === pick?.id);
  const dealtWith = !!found && !!pick && waitsForYou(pick.section) && found.section !== pick.section;
  return found && !dealtWith ? found : entries.find((e) => waitsForYou(e.section));
}

function lastSpan(item: Item, days: DayActivity): Span | undefined {
  const spans = item.session ? days[item.session] ?? [] : [];
  return spans[spans.length - 1];
}

/** When the agent last did something in this chat, or null when the logs don't say. */
export function lastActive(item: Item, days: DayActivity): number | null {
  const last = lastSpan(item, days);
  if (last) return last.to * 1000;
  return item.source.kind === "session" ? item.since : null;
}

/** When the current stretch of work began. */
export function workingSince(item: Item, days: DayActivity): number {
  const last = lastSpan(item, days);
  return item.source.kind === "task" && last?.kind === "work" ? last.from * 1000 : item.since;
}

/** The full hour today's first activity falls in: where every day strip starts. */
export function stripStart(days: DayActivity, now: number): number {
  const first = Math.min(now - HOUR_MS, ...Object.values(days).flatMap((spans) => (spans.length ? [spans[0].from * 1000] : [])));
  return new Date(first).setMinutes(0, 0, 0);
}

export type Bar = { kind: Span["kind"]; left: number; width: number };

/** A day's spans as percentages of the strip. Short ones keep a visible width. */
export function bars(spans: Span[], start: number, now: number): Bar[] {
  const pct = (ms: number) => Math.max(0, Math.min(100, ((ms - start) / (now - start)) * 100));
  return spans.map((s) => {
    const left = Math.min(pct(s.from * 1000), 100 - MIN_WIDTH_PCT);
    return { kind: s.kind, left, width: Math.max(MIN_WIDTH_PCT, pct(s.to * 1000) - left) };
  });
}

export type Tick = { at: number; left: number };

export function hourTicks(start: number, now: number): Tick[] {
  const step = Math.max(1, Math.ceil((now - start) / HOUR_MS / 10)) * HOUR_MS;
  const out: Tick[] = [];
  for (let at = start; at < now; at += step) out.push({ at, left: ((at - start) / (now - start)) * 100 });
  return out;
}

const PERIODS: [string, number][] = [["Earlier today", 0], ["Yesterday", 1], ["Last 7 days", 6], ["Last 30 days", 29], ["Older", Infinity]];

export type Period = { label: string; rows: SessionRow[] };

export function past(rows: SessionRow[], skip: ReadonlySet<string>, limit: number, now = Date.now()): { periods: Period[]; left: number } {
  const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const all = rows.filter((r) => !r.saved && !r.marks.archived && !skip.has(r.id)).sort((a, b) => Date.parse(b.last_active) - Date.parse(a.last_active));
  const periods: Period[] = [];
  for (const row of all.slice(0, limit)) {
    const days = Math.round((midnight(now) - midnight(Date.parse(row.last_active))) / (24 * HOUR_MS));
    const label = PERIODS.find(([, max]) => days <= max)![0];
    const open = periods[periods.length - 1];
    if (open?.label === label) open.rows.push(row);
    else periods.push({ label, rows: [row] });
  }
  return { periods, left: Math.max(0, all.length - limit) };
}
