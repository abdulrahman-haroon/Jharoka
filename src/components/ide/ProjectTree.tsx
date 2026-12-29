import { useEffect, useState } from "react";
import { markedId, useMarks } from "../../features/marks";
import { sessionHistory, type AgentTask, type Marks, type Session, type SessionRow } from "../../api";
import { buildGroups, type GroupInfo } from "../../features/groups";
import type { ProjectInfo, Tone } from "../../features/projects";
import { duration } from "../../format";
import { ChevronIcon, FolderIcon, PlusIcon, PushPinIcon, RefreshIcon, SearchIcon } from "../Icons";
import { Mark } from "./Mark";
import { AgentIcon, providerName } from "../Agents";

type Chat = { key: string; title: string; tone: Tone; at: number; agent: Session["provider"]; task?: string; session?: string; sid?: string | null; pinned?: boolean };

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
const running = (s: Session) => s.state === "working" || s.agents_running > 0 || s.background.length > 0;
const toneOf = (s: Session): Tone => (s.state === "needs_you" ? "need" : running(s) ? "work" : SESSION_TONE[s.state] ?? "idle");
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });
const isOn = (c: Chat, active: TreeProps["active"]) => !!active && ((!!c.task && active.task === c.task) || (!!c.sid && active.session === c.sid));

function chatsOf(project: string, tasks: AgentTask[], sessions: Session[], past: SessionRow[], active: TreeProps["active"], marks: Record<string, Marks>, needle = ""): Chat[] {
  const own = tasks.filter((t) => t.project === project && t.status !== "stopped");
  const taken = new Set(own.flatMap((t) => [t.session_id, t.resumed]));
  const recent = new Set(sessions.map((s) => s.id));
  const all = [
    ...own.map((t): Chat => {
      const sid = t.session_id ?? t.resumed;
      const elsewhere = t.status === "idle" && sessions.some((s) => s.id === sid && running(s));
      return { key: t.id, task: t.id, sid, title: t.items.find((i) => i.kind === "you")?.text ?? "New chat", agent: t.agent, tone: elsewhere ? "work" : TASK_TONE[t.status], at: Date.parse(t.started) };
    }),
    ...sessions.filter((s) => s.project === project && !taken.has(s.id)).map((s): Chat => ({ key: s.id, session: s.id, sid: s.id, title: s.title || "Untitled", agent: s.provider, tone: toneOf(s), at: Date.parse(s.last_active) })),
    ...past.filter((s) => s.project === project && !taken.has(s.id) && !recent.has(s.id)).map((s): Chat => ({ key: s.id, session: s.id, sid: s.id, title: s.title || s.last_prompt || "Untitled", agent: s.provider, tone: "idle", at: Date.parse(s.last_active) })),
  ].map((c: Chat): Chat => {
    const mine = marks[markedId(marks, [tasks.find((x) => x.id === c.task)?.session_id, c.sid]) ?? ""];
    return mine ? { ...c, title: mine.name || c.title, pinned: mine.pinned } : c;
  }).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
  if (needle) return all.filter((c) => c.title.toLowerCase().includes(needle)).slice(0, 20);
  return all.filter((c, i) => c.pinned || i < PER_PROJECT || isOn(c, active));
}

export function ProjectTree({ projects, groups, tasks, sessions, active, onProject, onChat, onAdd, onRefresh }: TreeProps) {
  const [toggled, setToggled] = useState(kept.toggled);
  const [past, setPast] = useState(kept.past);
  const [find, setFind] = useState("");
  const marks = useMarks();
  const needle = find.trim().toLowerCase();
  const loadPast = () => { sessionHistory().then((rows) => setPast((kept.past = rows))).catch(() => setPast([])); };
  useEffect(loadPast, [tasks.length, sessions.length, marks]);
  const isOpen = (key: string, byDefault: boolean) => toggled[key] ?? byDefault;
  const toggle = (key: string, byDefault: boolean) => {
    setToggled((t) => (kept.toggled = { ...t, [key]: !(t[key] ?? byDefault) }));
  };
  const shown = groups.length ? groups : buildGroups(projects, { labels: {}, moves: {} });
  const activeChat = active?.task ?? active?.session ?? null;
  const activeProject = projects.find((p) => p.name === active?.project);
  const activeGroup = activeProject ? activeProject.group || "other" : null;
  useEffect(() => {
    if (!activeChat || !activeProject) return;
    if (!past) loadPast();
    setToggled((t) => (kept.toggled = { ...t, [`p:${activeProject.name}`]: true, [`g:${activeGroup}`]: true }));
  }, [activeChat, activeProject?.name, activeGroup]);


  const openProject = (p: ProjectInfo) => isOpen(`p:${p.name}`, chatsOf(p.name, tasks, sessions, past ?? [], active, marks).some((c) => c.tone !== "idle"));
  const allClosed = !projects.some(openProject) && !shown.some((g) => isOpen(`g:${g.key}`, true) && shown.length > 1);
  const toggleAll = () => setToggled((t) => (kept.toggled = {
    ...t,
    ...Object.fromEntries(projects.map((p) => [`p:${p.name}`, false])),
    ...Object.fromEntries(shown.map((g) => [`g:${g.key}`, allClosed])),
  }));

  const dotOf = (p: ProjectInfo, chats: Chat[]): Tone => (p.tone !== "need" && chats.some((c) => c.tone === "work") ? "work" : p.tone);
  const found = (p: ProjectInfo) => !needle || p.name.toLowerCase().includes(needle) || chatsOf(p.name, tasks, sessions, past ?? [], active, marks, needle).length > 0;
  const projectRow = (p: ProjectInfo) => {
    const chats = chatsOf(p.name, tasks, sessions, past ?? [], active, marks, p.name.toLowerCase().includes(needle) ? "" : needle);
    const live = chats.some((c) => c.tone !== "idle");
    const dot = dotOf(p, chats);
    const key = `p:${p.name}`;
    const open = !!needle || isOpen(key, live);
    return (
      <li key={p.name}>
        <div className={`ide-row ide-row-project ${active?.project === p.name && !active.task && !active.session ? "ide-row-on" : ""}`}>
          <button type="button" className={`ide-twist ${open ? "ide-twist-open" : ""}`} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${p.name}`} onClick={() => toggle(key, live)}><ChevronIcon size={13} /></button>
          <button type="button" className="ide-row-main" aria-expanded={open} title={`${p.name}: ${p.sub}`} onClick={() => toggle(key, live)}>
            <FolderIcon size={14} />
            <span className="ide-row-name">{p.name}</span>
          </button>
          {dot !== "idle" && <span className={`sh-dot sh-${dot}`} aria-hidden="true" />}
        </div>
        {open && (
          <ul>
            {chats.length === 0 && (
              <li><button type="button" className="ide-row ide-row-chat ide-row-new" onClick={() => onProject(p.name)}><PlusIcon size={13} /><span className="ide-row-name">{past ? "No chats yet. Start one" : "Loading chats…"}</span></button></li>
            )}
            {chats.map((c) => (
              <li key={c.key}>
                <button type="button" ref={isOn(c, active) ? reveal : undefined} aria-current={isOn(c, active) || undefined} className={`ide-row ide-row-chat ${isOn(c, active) ? "ide-row-on" : ""}`} onClick={() => onChat(p.name, { task: c.task, session: c.session })}>
                  <span className="ide-mark" role="img" aria-label={providerName(c.agent)} title={providerName(c.agent)}><AgentIcon provider={c.agent} size={13} /></span>
                  <span className="ide-row-name">{c.title}</span>
                  {c.pinned && <span className="ide-pin" role="img" aria-label="pinned"><PushPinIcon size={11} /></span>}
                  {c.tone !== "idle" && <Mark tone={c.tone} />}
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
        <button type="button" className="ide-tool" aria-label={allClosed ? "Expand all groups" : "Collapse all"} title={allClosed ? "Expand all groups" : "Collapse all"} onClick={toggleAll}><ChevronIcon size={13} up={!allClosed} /></button>
        <button type="button" className="ide-tool" aria-label="Add or clone a project" title="Add or clone a project" onClick={onAdd}><PlusIcon size={14} /></button>
        <button type="button" className="ide-tool" aria-label="Refresh" title="Refresh" onClick={() => { if (past) loadPast(); onRefresh(); }}><RefreshIcon size={13} /></button>
      </div>
      {projects.length > 0 && (
        <div className="ck-find">
          <SearchIcon size={13} />
          <input type="search" aria-label="Search projects and chats" placeholder="Search projects and chats" value={find} spellCheck={false} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }} />
        </div>
      )}
      {needle && !projects.some(found) && <p className="ide-tree-empty">No project or chat matches.</p>}
      {projects.length === 0 && <p className="ide-tree-empty">No projects yet. Add a folder to start.</p>}
      {shown.map((g) => {
        const key = `g:${g.key}`;
        const open = !!needle || isOpen(key, true);
        const mine = projects.filter((p) => (shown.length === 1 || (p.group || "other") === g.key) && found(p));
        if (needle && mine.length === 0) return null;
        const dots = mine.map((p) => dotOf(p, chatsOf(p.name, tasks, sessions, past ?? [], active, marks)));
        const dot = dots.includes("need") ? "need" : dots.includes("work") ? "work" : "";
        return (
          <div key={g.key}>
            {shown.length > 1 && (
              <button type="button" className="ide-group" aria-expanded={open} onClick={() => toggle(key, true)}>
                <span className={`ide-twist ${open ? "ide-twist-open" : ""}`}><ChevronIcon size={13} /></span>
                {g.label}
                {!open && dot && <span className={`sh-dot sh-${dot}`} role="img" aria-label={dot === "need" ? "needs you" : "working"} />}
              </button>
            )}
            {open && <ul>{mine.map(projectRow)}</ul>}
          </div>
        );
      })}
    </section>
  );
}
