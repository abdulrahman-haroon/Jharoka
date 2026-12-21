import type { AgentTask, PlanLimit, Project, Session, TaskStatus } from "../api";
import { providerName } from "../components/Agents";
import { since } from "../format";
import { toolSummary } from "./tools";

export type Tone = "need" | "work" | "done" | "idle";

export type ProjectInfo = {
  name: string;
  path: string;
  tone: Tone;
  sub: string;
  pending: number;
  last: number;
  group: string;
};

const RECENT_MS = 24 * 3600 * 1000;
const RANK: Record<Tone, number> = { need: 0, work: 1, done: 2, idle: 3 };

export const isBusy = (s: Session) => s.state === "working" || s.state === "needs_you" || s.agents_running > 0;

export function busyText(s: Session) {
  if (s.state === "needs_you") return "waiting for you";
  if (s.state === "working") return "working";
  return `${s.agents_running} background agent${s.agents_running === 1 ? "" : "s"} working`;
}

export const sameProject = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function initials(name: string) {
  const parts = name.split(/[^A-Za-z0-9]+|(?=[A-Z][a-z])/).filter(Boolean);
  const two = parts.length >= 2 ? parts[0][0] + parts[1][0] : name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2);
  return (two || "?").toUpperCase();
}

export function taskTone(status: TaskStatus): Tone {
  return status === "waiting" ? "need" : status === "working" ? "work" : status === "idle" ? "done" : "idle";
}

export function taskTitle(t: AgentTask) {
  const first = t.items.find((i) => i.kind === "you")?.text.split("\n")[0].trim();
  return first || `Task in ${t.project}`;
}

export function taskActivity(t: AgentTask) {
  if (t.status === "waiting") return t.pending[0]?.kind === "question" ? "has a question for you" : "waiting for your OK";
  if (t.status === "error") return "failed";
  if (t.status === "stopped") return "stopped";
  if (t.status === "idle") return t.files.length ? `done, ${t.files.length} file${t.files.length === 1 ? "" : "s"} changed` : "ready for your next message";
  const last = [...t.items].reverse().find((i) => i.kind === "tool" || i.kind === "agent");
  return last ? (last.kind === "tool" ? toolSummary(last.text) : "writing a reply") : "starting";
}

export function projectInfos(projects: Project[], tasks: AgentTask[], sessions: Session[], now = Date.now()): ProjectInfo[] {
  return projects
    .map((p) => {
      const own = tasks.filter((t) => sameProject(t.project, p.name));
      const live = sessions.filter((s) => sameProject(s.project, p.name));
      const pending = own.reduce((n, t) => n + t.pending.length, 0);
      const times = [...live.map((s) => Date.parse(s.last_active)), ...own.map((t) => Date.parse(t.started))].filter(Number.isFinite);
      const last = Math.max(0, p.last || 0, ...times);
      const workingSession = live.find((s) => s.state === "working" || s.agents_running > 0);
      let tone: Tone = "idle";
      let sub = last ? `Idle · ${since(new Date(last).toISOString(), now)}` : "Idle";
      if (pending > 0 || live.some((s) => s.state === "needs_you")) {
        tone = "need";
        sub = "Needs you";
      } else if (own.some((t) => t.status === "working") || workingSession) {
        tone = "work";
        sub = `${workingSession && !own.some((t) => t.status === "working") ? providerName(workingSession.provider) : "Claude"} · ${workingSession && workingSession.state !== "working" ? busyText(workingSession) : "working"}`;
      } else if (own.some((t) => t.status === "idle") || live.some((s) => s.state === "done")) {
        tone = "done";
        sub = last ? `Done · ${since(new Date(last).toISOString(), now)} ago` : "Done";
      } else if (last && now - last < RECENT_MS) {
        tone = "done";
        sub = `Used ${since(new Date(last).toISOString(), now)} ago`;
      }
      return { name: p.name, path: p.path, tone, sub, pending, last, group: p.group };
    })
    .sort((a, b) => RANK[a.tone] - RANK[b.tone] || b.last - a.last || a.name.localeCompare(b.name));
}

export function claudeFiveHour(limits: PlanLimit[]) {
  return limits.find((l) => l.provider === "claude" && /5.?hour/i.test(l.window)) ?? limits.find((l) => l.provider === "claude") ?? null;
}

export const limitLevel = (percent: number) => (percent >= 90 ? "sh-lvl-high" : percent >= 75 ? "sh-lvl-warn" : "");

export function claudeWeek(limits: PlanLimit[]) {
  return limits.find((l) => l.provider === "claude" && /week/i.test(l.window)) ?? null;
}

export function limitLabel(l: PlanLimit) {
  return `${l.estimate ? "~" : ""}${Math.round(l.used_percent)}%`;
}

export function clock(iso: string | number) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}
