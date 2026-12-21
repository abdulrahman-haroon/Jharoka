// The workspace model: every chat (a "moon") with one lane, the queues the UI lists, and the
// per-group buckets the orbit draws. Pure: no React, no invoke. Test: node scripts/test-workspace.mjs
import type { AgentTask, Project, Provider, Session } from "../api";

export type Lane = "need" | "work" | "review" | "idle";

export type Moon = {
  id: string;
  project: string;
  title: string;
  provider: Provider;
  lane: Lane;
  /** When the current state began (ms). */
  since: number;
  /** Percent of the context window, when known. */
  contextPct: number | null;
  /** Past the point where a new chat is cheaper than going on. */
  big: boolean;
  cost: number;
  files: number;
  kind: "task" | "session";
  /** The session id that opens it in the Cockpit, when there is one. */
  session: string | null;
};

/** 150K of a 200K window, the same point where the Cockpit warns. */
export const BIG_CONTEXT_PCT = 75;
const DAY_MS = 24 * 3600 * 1000;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ms = (iso: string | null | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : fallback;
};
const big = (pct: number | null) => pct != null && pct >= BIG_CONTEXT_PCT;

function taskLane(t: AgentTask): Lane {
  if (t.status === "waiting" || t.pending.length > 0) return "need";
  if (t.status === "working") return "work";
  return t.status === "idle" ? "review" : "idle";
}

function sessionLane(s: Session, now: number): Lane {
  if (s.state === "needs_you") return "need";
  if (s.state === "working" || s.agents_running > 0) return "work";
  return s.state === "done" && now - ms(s.last_active, 0) < DAY_MS ? "review" : "idle";
}

/** Chats Jharoka started (tasks) plus sessions seen in hooks and logs. A session that a task already
 *  covers is not listed twice, and idle sessions older than a day are left out as quiet. */
export function moonsOf(tasks: AgentTask[], sessions: Session[], now = Date.now()): Moon[] {
  const taskSessions = new Set(tasks.map((t) => t.session_id).filter(Boolean));
  const fromTasks = tasks.map<Moon>((t) => ({
    id: `task:${t.id}`,
    project: t.project,
    title: t.items.find((i) => i.kind === "you")?.text.split("\n")[0].trim() || `Task in ${t.project}`,
    provider: "claude",
    lane: taskLane(t),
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
      lane: sessionLane(s, now),
      since: ms(s.state_since, ms(s.last_active, now)),
      contextPct: s.context_pct,
      big: big(s.context_pct),
      cost: s.cost,
      files: 0,
      kind: "session",
      session: s.id,
    }))
    .filter((m) => m.lane !== "idle" || now - m.since < DAY_MS);
  return [...fromTasks, ...fromSessions];
}

/** The lists beside the orbit: what needs you (longest waiting first), what is ready to look at
 *  (newest first) and what is running (longest running first). */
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
  /** Inner ring: something needs you or is ready to look at. */
  attention: Bucket[];
  /** Outer ring: chats exist and none waits for you. */
  active: Bucket[];
  /** Folded into one "+N quiet" chip. */
  quiet: Bucket[];
};

/** One bucket per group. Projects are ordered by how soon they need a person; `limit` caps the
 *  outer ring and sends the rest to quiet, so 33 repos stay readable. */
export function buckets(projects: Project[], moons: Moon[], limit = 8): GroupBucket[] {
  const groups = new Map<string, GroupBucket>();
  const rank = (b: Bucket) => (b.moons.some((m) => m.lane === "need") ? 0 : 1);
  for (const p of projects) {
    const key = p.group || "other";
    const g = groups.get(key) ?? { key, attention: [], active: [], quiet: [] };
    const own = moons.filter((m) => same(m.project, p.name));
    const b: Bucket = { name: p.name, moons: own };
    if (own.some((m) => m.lane === "need" || m.lane === "review")) g.attention.push(b);
    else if (own.some((m) => m.lane === "work")) g.active.push(b);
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
