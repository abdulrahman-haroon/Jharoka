import { useState } from "react";
import { sessionHistory, type AgentTask, type Session, type SessionRow } from "../../api";
import { buildGroups, type GroupInfo } from "../../features/groups";
import type { ProjectInfo, Tone } from "../../features/projects";
import { duration } from "../../format";
import { ChevronIcon, FolderIcon, PlusIcon, RefreshIcon } from "../Icons";
import { Mark } from "./Mark";

type Chat = { key: string; title: string; tone: Tone; at: number; task?: string; session?: string };

export type TreeProps = {
  projects: ProjectInfo[];
  groups: GroupInfo[];
  tasks: AgentTask[];
  sessions: Session[];
  active: { project: string; task: string | null; session: string | null } | null;
  onProject: (name: string) => void;
  onChat: (project: string, target: { task?: string; session?: string }) => void;
  onAdd: () => void;
  onRefresh: () => void;
};

const PER_PROJECT = 5;
const kept: { toggled: Record<string, boolean>; past: SessionRow[] | null } = { toggled: {}, past: null };
const TASK_TONE: Record<AgentTask["status"], Tone> = { working: "work", waiting: "need", idle: "done", error: "need", stopped: "idle" };
const SESSION_TONE: Record<string, Tone> = { working: "work", needs_you: "need", done: "done" };

function chatsOf(project: string, tasks: AgentTask[], sessions: Session[], past: SessionRow[]): Chat[] {
  const own = tasks.filter((t) => t.project === project && t.status !== "stopped");
  const taken = new Set(own.map((t) => t.session_id));
  const recent = new Set(sessions.map((s) => s.id));
  return [
    ...own.map((t): Chat => ({ key: t.id, task: t.id, title: t.items.find((i) => i.kind === "you")?.text ?? "New chat", tone: TASK_TONE[t.status], at: Date.parse(t.started) })),
    ...sessions.filter((s) => s.project === project && !taken.has(s.id)).map((s): Chat => ({ key: s.id, session: s.id, title: s.title || "Untitled", tone: SESSION_TONE[s.state] ?? "idle", at: Date.parse(s.last_active) })),
    ...past.filter((s) => s.project === project && !taken.has(s.id) && !recent.has(s.id)).map((s): Chat => ({ key: s.id, session: s.id, title: s.marks.name || s.title || s.last_prompt || "Untitled", tone: "idle", at: Date.parse(s.last_active) })),
  ].sort((a, b) => b.at - a.at).slice(0, PER_PROJECT);
}

export function ProjectTree({ projects, groups, tasks, sessions, active, onProject, onChat, onAdd, onRefresh }: TreeProps) {
  const [toggled, setToggled] = useState(kept.toggled);
  const [past, setPast] = useState(kept.past);
  const loadPast = () => { sessionHistory().then((rows) => setPast((kept.past = rows))).catch(() => setPast([])); };
  const isOpen = (key: string, byDefault: boolean) => toggled[key] ?? byDefault;
  const toggle = (key: string, byDefault: boolean) => {
    if (!past && key.startsWith("p:") && !isOpen(key, byDefault)) loadPast();
    setToggled((t) => (kept.toggled = { ...t, [key]: !(t[key] ?? byDefault) }));
  };
  const shown = groups.length ? groups : buildGroups(projects, { labels: {}, moves: {} });

  const projectRow = (p: ProjectInfo) => {
    const chats = chatsOf(p.name, tasks, sessions, past ?? []);
    const live = chats.some((c) => c.tone !== "idle");
    const key = `p:${p.name}`;
    const open = isOpen(key, live);
    return (
      <li key={p.name}>
        <div className={`ide-row ide-row-project ${active?.project === p.name && !active.task && !active.session ? "ide-row-on" : ""}`}>
          <button type="button" className={`ide-twist ${open ? "ide-twist-open" : ""}`} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${p.name}`} onClick={() => toggle(key, live)}><ChevronIcon size={13} /></button>
          <button type="button" className="ide-row-main" title={`${p.name}: ${p.sub}`} onClick={() => onProject(p.name)}>
            <FolderIcon size={14} />
            <span className="ide-row-name">{p.name}</span>
          </button>
          {p.tone !== "idle" && <span className={`sh-dot sh-${p.tone}`} aria-hidden="true" />}
        </div>
        {open && (
          <ul>
            {chats.length === 0 && (
              <li><button type="button" className="ide-row ide-row-chat ide-row-new" onClick={() => onProject(p.name)}><PlusIcon size={13} /><span className="ide-row-name">{past ? "No chats yet. Start one" : "Loading chats…"}</span></button></li>
            )}
            {chats.map((c) => (
              <li key={c.key}>
                <button type="button" className={`ide-row ide-row-chat ${(c.task && active?.task === c.task) || (c.session && active?.session === c.session) ? "ide-row-on" : ""}`} onClick={() => onChat(p.name, { task: c.task, session: c.session })}>
                  <Mark tone={c.tone} />
                  <span className="ide-row-name">{c.title}</span>
                  <span className="ide-row-time">{duration(Date.now() - c.at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className="ide-projects" aria-label="Projects">
      <div className="ide-head">
        <span>Projects</span>
        <button type="button" className="ide-tool" aria-label="Add or clone a project" title="Add or clone a project" onClick={onAdd}><PlusIcon size={14} /></button>
        <button type="button" className="ide-tool" aria-label="Refresh" title="Refresh" onClick={() => { if (past) loadPast(); onRefresh(); }}><RefreshIcon size={13} /></button>
      </div>
      {projects.length === 0 && <p className="ide-tree-empty">No projects yet. Add a folder to start.</p>}
      {shown.map((g) => {
        const key = `g:${g.key}`;
        const open = isOpen(key, true);
        return (
          <div key={g.key}>
            {shown.length > 1 && (
              <button type="button" className="ide-group" aria-expanded={open} onClick={() => toggle(key, true)}>
                <span className={`ide-twist ${open ? "ide-twist-open" : ""}`}><ChevronIcon size={13} /></span>
                {g.label}
              </button>
            )}
            {open && <ul>{projects.filter((p) => shown.length === 1 || (p.group || "other") === g.key).map(projectRow)}</ul>}
          </div>
        );
      })}
    </section>
  );
}
