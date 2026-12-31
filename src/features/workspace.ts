import type { AgentTask, Project, Provider, Session } from "../api";
import { clustered } from "./links.ts";

export type Listed = Pick<Project, "name" | "group" | "last">;

export type Lane = "need" | "work" | "review" | "idle";

export type Moon = {
  id: string;
  project: string;
  title: string;
  provider: Provider;
  lane: Lane;
    since: number;
    contextPct: number | null;
    big: boolean;
  cost: number;
  files: number;
  kind: "task" | "session";
    session: string | null;
};

export const BIG_CONTEXT_PCT = 75;
const DAY_MS = 24 * 3600 * 1000;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ms = (iso: string | null | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : fallback;
};
const big = (pct: number | null) => pct != null && pct >= BIG_CONTEXT_PCT;

function taskLane(t: AgentTask, reviewed: ReadonlySet<string>): Lane {
  if (t.status === "waiting" || t.pending.length > 0) return "need";
  if (t.status === "working") return "work";
  return t.status === "idle" && !reviewed.has(reviewKey(t)) ? "review" : "idle";
}

function sessionLane(s: Session): Lane {
  if (s.state === "needs_you") return "need";
  if (s.state === "working" || s.agents_running > 0) return "work";
  return "idle";
}

export function moonsOf(tasks: AgentTask[], sessions: Session[], now = Date.now(), reviewed: ReadonlySet<string> = new Set()): Moon[] {
  const taskSessions = new Set(tasks.map((t) => t.session_id).filter(Boolean));
  const fromTasks = tasks.map<Moon>((t) => ({
    id: `task:${t.id}`,
    project: t.project,
    title: t.items.find((i) => i.kind === "you")?.text.split("\n")[0].trim() || `Task in ${t.project}`,
    provider: t.agent,
    lane: taskLane(t, reviewed),
    since: ms(t.started, now),
    contextPct: t.context_pct,
    big: big(t.context_pct),
    cost: t.cost_usd ?? 0,
    files: t.files.length,
    kind: "task",
    session: t.session_id,
  }));
  const fromSessions = sessions
    .filter((s) => !taskSessions.has(s.id))
    .map<Moon>((s) => ({
      id: `session:${s.id}`,
      project: s.project,
      title: s.title,
      provider: s.provider,
      lane: sessionLane(s),
      since: ms(s.state_since, ms(s.last_active, now)),
      contextPct: null,
      big: false,
      cost: s.cost,
      files: 0,
      kind: "session",
      session: s.id,
    }))
    .filter((m) => m.lane !== "idle" || now - m.since < DAY_MS);
  return [...fromTasks, ...fromSessions];
}

export function queues(moons: Moon[]) {
  const pick = (lane: Lane) => moons.filter((m) => m.lane === lane);
  return {
    need: pick("need").sort((a, b) => a.since - b.since),
    review: pick("review").sort((a, b) => b.since - a.since),
    work: pick("work").sort((a, b) => a.since - b.since),
  };
}

export type Bucket = { name: string; moons: Moon[] };
export type GroupBucket = {
  key: string;
    attention: Bucket[];
    active: Bucket[];
    quiet: Bucket[];
};

export function buckets(projects: Listed[], moons: Moon[], limit = 8, now = Date.now(), inUse: readonly string[] = []): GroupBucket[] {
  const groups = new Map<string, GroupBucket>();
  const rank = (b: Bucket) => (b.moons.some((m) => m.lane === "need") ? 0 : b.moons.some((m) => m.lane === "work") ? 1 : 2);
  for (const p of projects) {
    const key = p.group || "other";
    const g = groups.get(key) ?? { key, attention: [], active: [], quiet: [] };
    const own = moons.filter((m) => same(m.project, p.name));
    const b: Bucket = { name: p.name, moons: own };
    if (inUse.some((n) => same(n, p.name)) || own.some((m) => m.lane === "need" || m.lane === "work" || m.lane === "review")) g.attention.push(b);
    else if (p.last > 0 && now - p.last < DAY_MS) g.active.push(b);
    else g.quiet.push(b);
    groups.set(key, g);
  }
  const recent = new Map(projects.map((p) => [p.name, p.last]));
  const byRecent = (a: Bucket, b: Bucket) => (recent.get(b.name) ?? 0) - (recent.get(a.name) ?? 0) || a.name.localeCompare(b.name);
  for (const g of groups.values()) {
    g.attention.sort((a, b) => rank(a) - rank(b) || byRecent(a, b));
    g.active.sort(byRecent);
    g.quiet.sort(byRecent);
    g.quiet.unshift(...g.active.splice(limit));
  }
  return [...groups.values()].sort((a, b) => Number(a.key === "other") - Number(b.key === "other") || a.key.localeCompare(b.key));
}

const GAP_DEG = 10;
const MIN_SPACING = 120;

export type Point = { x: number; y: number };
export type Placed = Point & { name: string; ring: "inner" | "outer"; group: string; moons: Moon[] };
export type QuietChip = { group: string; names: string[] };
export type Layout = { placed: Placed[]; chips: QuietChip[] };
export type Frame = { cx: number; cy: number; rIn: number; rOut: number; spacing?: number };

const at = (f: Frame, r: number, deg: number): Point => ({ x: f.cx + r * Math.cos((deg * Math.PI) / 180), y: f.cy + r * Math.sin((deg * Math.PI) / 180) });
const spread = (n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => from + ((i + 0.5) / n) * (to - from));
const room = (r: number, from: number, to: number, spacing: number) => Math.max(1, Math.floor((((to - from) / 360) * 2 * Math.PI * r) / spacing));

export function layout(groups: GroupBucket[], frame: Frame, family: ReadonlyMap<string, string> = new Map()): Layout {
  const spacing = frame.spacing ?? MIN_SPACING;
  const weight = groups.map((g) => Math.max(2, g.attention.length + g.active.length + g.quiet.length));
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  const gap = groups.length > 1 ? GAP_DEG : 0;
  const placed: Placed[] = [];
  const chips: QuietChip[] = [];
  let start = -90;
  groups.forEach((g, i) => {
    const span = (weight[i] / total) * 360;
    const from = start + gap / 2;
    const to = start + span - gap / 2;
    start += span;
    const innerRoom = room(frame.rIn, from, to, spacing);
    const outerRoom = room(frame.rOut, from, to, spacing);
    const attention = clustered(g.attention, family);
    const inner = attention.slice(0, innerRoom);
    const spilled = attention.slice(innerRoom);
    const outer = [...g.active, ...spilled];
    const quiet = g.quiet;
    const ordered = clustered([...outer, ...quiet], family);
    const outerShown = ordered.slice(0, outerRoom);
    const folded = ordered.slice(outerRoom);
    spread(inner.length, from, to).forEach((deg, k) => placed.push({ ...at(frame, frame.rIn, deg), name: inner[k].name, ring: "inner", group: g.key, moons: inner[k].moons }));
    const slots = spread(outerShown.length, from, to);
    outerShown.forEach((b, k) => placed.push({ ...at(frame, frame.rOut, slots[k]), name: b.name, ring: "outer", group: g.key, moons: b.moons }));
    if (folded.length) chips.push({ group: g.key, names: folded.map((b) => b.name) });
  });
  return { placed, chips };
}

export const reviewKey = (t: AgentTask) => `${t.id}:${t.started}:${t.items.length}`;

export function reviewQueue(tasks: AgentTask[], reviewed: ReadonlySet<string>): AgentTask[] {
  return tasks
    .filter((t) => (t.status === "idle" || (t.status === "stopped" && !!t.worktree)) && t.items.some((i) => i.kind === "agent") && !reviewed.has(reviewKey(t)))
    .sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
}

export function lastReply(t: AgentTask): string {
  return [...t.items].reverse().find((i) => i.kind === "agent")?.text.trim() ?? "";
}

export function bigChats(moons: Moon[], limit = 3): Moon[] {
  return moons
    .filter((m) => m.big && m.session !== null)
    .sort((a, b) => (b.contextPct ?? 0) - (a.contextPct ?? 0))
    .slice(0, limit);
}

export const baseProject = (name: string) => name.replace(/-jharoka-[0-9a-f]{8}-[a-z]+$/, "");
