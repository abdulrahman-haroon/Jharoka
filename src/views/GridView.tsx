import { useCallback, useEffect, useRef, useState } from "react";
import { markSessionChecked, sessionHistory, type SessionRow } from "../api";
import { AgentIcon, providerName } from "../components/Agents";
import { CloseIcon, GridIcon, PlusIcon } from "../components/Icons";
import { ProjectMark } from "../components/ProjectMark";
import type { ChatTab } from "../components/ide/Tabs";
import { CockpitView, type CockpitTarget } from "./CockpitView";
import { fits, layout, MIN_PANE_H, sameChat, type Grid, type Pane } from "../features/grids";
import { since } from "../format";
import "../code.css";
import "../grid.css";

type Shared = Omit<React.ComponentProps<typeof CockpitView>, "target" | "onChat" | "onSelected" | "side" | "lead" | "draftKey">;

type Props = {
  grid: Grid;
  shared: Shared;
  onChange: (grid: Grid) => void;
  onAdd: (chat: ChatTab) => void;
  onLeave: (pane: Pane) => void;
  onReplace: (pane: Pane, chat: ChatTab) => void;
  onFocus: (project: string) => void;
  onNewProject: (old?: Pane) => void;
  reveal: { id: string; seq: number } | null;
};

const chatTarget = (pane: Pane, live: boolean): CockpitTarget => ({ project: pane.project, task: live ? pane.task : null, session: pane.session, fresh: !pane.session && !(live && pane.task), seq: 0 });

function Cell({ pane, shared, maxed, hidden, onUpdate, onLeave, onSwitch, onMax, onMove, onFocus }: { pane: Pane; shared: Shared; maxed: boolean; hidden: boolean; onUpdate: (chat: ChatTab) => void; onLeave: () => void; onSwitch: () => void; onMax: () => void; onMove: (over: string) => void; onFocus: (project: string) => void }) {
  const [target, setTarget] = useState(() => chatTarget(pane, shared.tasks.some((t) => t.id === pane.task)));
  const update = useRef(onUpdate);
  update.current = onUpdate;
  const selected = useCallback((tab: ChatTab | null) => { if (tab) update.current(tab); }, []);
  const open = useCallback((project: string, to: { task?: string; session?: string; fresh?: boolean }) => setTarget((t) => ({ project, task: to.task ?? null, session: to.session ?? null, fresh: to.fresh, seq: t.seq + 1 })), []);
  const header = (e: React.MouseEvent) => !!(e.target as HTMLElement).closest(".ck-head") && !(e.target as HTMLElement).closest("button");
  const drag = (down: React.PointerEvent) => {
    if (down.button !== 0 || !header(down)) return;
    const stop = (up: PointerEvent) => {
      window.removeEventListener("pointerup", stop);
      const over = document.elementFromPoint(up.clientX, up.clientY)?.closest<HTMLElement>("[data-pane]")?.dataset.pane;
      if (over && over !== pane.id) onMove(over);
    };
    window.addEventListener("pointerup", stop);
  };
  const task = shared.tasks.find((t) => t.id === pane.task);
  const session = shared.data?.sessions.find((s) => s.id === pane.session);
  const need = task?.status === "waiting" || session?.state === "needs_you";
  const unseen = [pane.session, task?.session_id, task?.resumed].filter((id): id is string => !!id && !!shared.data?.unchecked.includes(id));
  const done = !need && unseen.length > 0;
  const seen = () => unseen.forEach((id) => markSessionChecked(id).then(shared.onRefresh).catch(() => {}));
  return (
    <div className={`grid-cell ${need ? "grid-cell-need" : done ? "grid-cell-done" : ""}`} data-pane={pane.id} hidden={hidden} onPointerDown={(e) => { seen(); drag(e); }} onKeyDown={seen} onDoubleClick={(e) => { if (header(e)) onMax(); }} onFocusCapture={() => onFocus(target.project)}>
      <CockpitView
        {...shared}
        target={target}
        onChat={open}
        onSelected={selected}
        draftKey={pane.id}
        lead={<>{done && <span className="grid-done">✓ Finished</span>}<ProjectMark project={target.project} /><span className="grid-project" title={target.project}>{target.project}</span></>}
        side={<>
          <button type="button" className="sh-icon-btn" title={maxed ? "Back to the grid (Esc)" : "Maximise"} aria-label={maxed ? "Back to the grid" : "Maximise"} aria-pressed={maxed} onClick={onMax}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={maxed ? "M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" : "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"} /></svg>
          </button>
          <button type="button" className="sh-icon-btn" title="Put another chat here (this one keeps running)" aria-label="Switch chat" onClick={onSwitch}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 8h14l-4-4M20 16H6l4 4" /></svg>
          </button>
          <button type="button" className="sh-icon-btn" title="Remove from group (the chat keeps running)" aria-label="Remove from group" onClick={onLeave}><CloseIcon size={12} /></button>
        </>}
      />
    </div>
  );
}

const plain = (title: string) => title.replace(/^[#>\s-]+/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim() || "Untitled";

function AddChat({ grid, title, shared, onPick, onNewProject, onClose }: { grid: Grid; title: string; shared: Shared; onPick: (chat: ChatTab) => void; onNewProject: () => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [past, setPast] = useState<SessionRow[]>([]);
  useEffect(() => { sessionHistory().then(setPast).catch(() => {}); }, []);
  const live = shared.tasks.filter((t) => t.status !== "stopped");
  const taken = new Set(live.flatMap((t) => [t.session_id, t.resumed]));
  const all: (ChatTab & { at: string })[] = [
    ...live.map((t) => ({ project: t.project, task: t.id, session: t.resumed ?? t.session_id, title: t.items.find((i) => i.kind === "you")?.text ?? "New chat", agent: t.agent, at: t.started })),
    ...past.filter((s) => !s.saved && !taken.has(s.id)).map((s) => ({ project: s.project, task: null, session: s.id, title: s.marks.name || s.title || s.last_prompt || "Untitled", agent: s.provider, at: s.last_active })),
  ];
  const needle = query.trim().toLowerCase();
  const match = (text: string) => !needle || text.toLowerCase().includes(needle);
  const chats = all.filter((c) => !grid.panes.some((p) => sameChat(p, c)) && match(`${c.project} ${c.title}`)).slice(0, 40);
  const projects = shared.projects.filter((p) => match(p.name)).slice(0, needle ? 8 : 4);
  return (
    <div className="code-quick-back add-chat-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
      <div className="add-chat" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="sh-icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}><CloseIcon size={12} /></button>
        </header>
        <input className="sh-input" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats or projects" aria-label="Search chats or projects" />
        <div className="add-chat-body">
          <h3>Start a new chat</h3>
          <div className="add-chat-new">
            {projects.map((p) => (
              <button key={p.name} type="button" title={`New task in ${p.name}`} onClick={() => onPick({ project: p.name, task: null, session: null, title: "New task" })}><ProjectMark project={p.name} /><span>{p.name}</span><PlusIcon size={12} /></button>
            ))}
            <button type="button" className="add-chat-project" title="Choose a folder or clone from GitHub" onClick={onNewProject}><PlusIcon size={14} /><span>Add a project</span></button>
          </div>
          {chats.length > 0 && <>
            <h3>{needle ? "Matching chats" : "Recent chats"}</h3>
            <ul>
              {chats.map((c) => (
                <li key={c.task ?? c.session}>
                  <button type="button" onClick={() => onPick({ project: c.project, task: c.task, session: c.session, title: c.title, agent: c.agent })}>
                    <ProjectMark project={c.project} />
                    <span className="add-chat-text"><b>{plain(c.title)}</b><small>{c.agent && <><AgentIcon provider={c.agent} size={12} /> {providerName(c.agent)} · </>}{c.project}</small></span>
                    <time>{c.task ? "Open now" : `${since(c.at)} ago`}</time>
                  </button>
                </li>
              ))}
            </ul>
          </>}
          {projects.length === 0 && chats.length === 0 && <p className="sh-s sh-t3">No chat or project matches.</p>}
        </div>
      </div>
    </div>
  );
}

export function GridView({ grid, shared, onChange, onAdd, onLeave, onReplace, onFocus, onNewProject, reveal }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<[number, number]>([0, 0]);
  const [maxed, setMaxed] = useState("");
  const [adding, setAdding] = useState("");
  const [sizing, setSizing] = useState(false);
  const [hover, setHover] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    if (!reveal) return;
    setMaxed((m) => (m === reveal.id ? m : ""));
    let tries = 0;
    const timer = setInterval(() => {
      const cell = document.querySelector<HTMLElement>(`[data-pane="${reveal.id}"]`);
      const box = cell?.querySelector("textarea");
      if (!box && ++tries < 20) return;
      clearInterval(timer);
      cell?.scrollIntoView({ block: "nearest" });
      box?.focus({ preventScroll: true });
    }, 100);
    return () => clearInterval(timer);
  }, [reveal]);
  useEffect(() => {
    const el = box.current!;
    const measure = () => setArea([el.clientWidth, el.clientHeight]);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
  return () => ro.disconnect();
  }, []);
  const one = grid.panes.some((p) => p.id === maxed) ? maxed : "";
  useEffect(() => {
    if (!one) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) setMaxed(""); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [one]);
  const max = fits(...area);
  const { cols, rows, cells } = layout(grid.panes.length, grid.size, max);
  const rowHeight = Math.max(MIN_PANE_H, Math.floor((area[1] - (rows - 1)) / rows));
  const move = (from: string, over: string) => {
    const panes = [...grid.panes];
    const a = panes.findIndex((p) => p.id === from);
    const b = panes.findIndex((p) => p.id === over);
    if (a < 0 || b < 0) return;
    panes.splice(b, 0, ...panes.splice(a, 1));
    onChange({ ...grid, panes });
  };
  const size = (value: Grid["size"]) => { setSizing(false); onChange({ ...grid, size: value }); };

  return (
    <div className="grid-view">
      <div className="grid-bar">
        <GridIcon size={14} />
        <input className="grid-name" key={grid.id} defaultValue={grid.name} maxLength={30} aria-label="Group name" title="Rename this group" onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== grid.name) onChange({ ...grid, name }); else e.target.value = grid.name; }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        <span className="sh-grow" />
        <span className="sh-s sh-t3 grid-hint">{one ? "Press Esc to go back to the grid" : "Drag a chat's title bar to move it, double-click to maximise"}</span>
        <div className="grid-size" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSizing(false); }} onKeyDown={(e) => { if (e.key === "Escape") setSizing(false); }}>
          <button type="button" className="sh-btn" aria-expanded={sizing} title="Columns × rows" onClick={() => setSizing(!sizing)}>{grid.size ? `${grid.size[0]} × ${grid.size[1]}` : "Auto size"}</button>
          {sizing && (
            <div className="grid-size-pop">
              <button type="button" className="sh-link" onClick={() => size(null)}>Auto</button>
              <div className="grid-size-cells" style={{ gridTemplateColumns: `repeat(${max[0]}, 18px)` }} onMouseLeave={() => setHover([0, 0])}>
                {Array.from({ length: max[0] * max[1] }, (_, i) => {
                  const c = (i % max[0]) + 1;
                  const r = Math.floor(i / max[0]) + 1;
                  return <button key={i} type="button" className={c <= hover[0] && r <= hover[1] ? "grid-size-on" : ""} aria-label={`${c} columns, ${r} rows`} onMouseEnter={() => setHover([c, r])} onFocus={() => setHover([c, r])} onClick={() => size([c, r])} />;
                })}
              </div>
              <span className="sh-s sh-t3">{hover[0] ? `${hover[0]} × ${hover[1]}` : `Up to ${max[0]} × ${max[1]} fits this window`}</span>
            </div>
          )}
        </div>
        <button type="button" className="sh-btn" onClick={() => setAdding("add")}><PlusIcon size={13} />Add chat</button>
      </div>
      <div ref={box} className="grid-cells" style={{ gridTemplateColumns: `repeat(${one ? 1 : cols}, minmax(0, 1fr))`, gridAutoRows: one ? "100%" : `${rowHeight}px` }}>
        {area[0] > 0 && grid.panes.map((p) => (
          <Cell key={p.id} pane={p} shared={shared} maxed={one === p.id} hidden={!!one && one !== p.id} onFocus={onFocus}
            onMax={() => setMaxed(one === p.id ? "" : p.id)}
            onMove={(over) => move(p.id, over)}
            onLeave={() => onLeave(p)}
            onSwitch={() => setAdding(p.id)}
            onUpdate={(chat) => {
              const next = { ...p, ...chat, title: chat.title === "Conversation" ? p.title : chat.title, agent: chat.agent ?? p.agent };
              if (JSON.stringify(next) !== JSON.stringify(p)) onChange({ ...grid, panes: grid.panes.map((x) => (x.id === p.id ? next : x)) });
            }} />
        ))}
        {!one && Array.from({ length: Math.max(0, cells - grid.panes.length) }, (_, i) => (
          <button key={`empty${i}`} type="button" className="grid-empty" onClick={() => setAdding("add")}><PlusIcon size={18} />Add a chat</button>
        ))}
      </div>
      {adding && <AddChat grid={grid} title={adding === "add" ? `Add a chat to ${grid.name}` : "Switch this chat"} shared={shared} onClose={() => setAdding("")} onNewProject={() => { setAdding(""); onNewProject(grid.panes.find((p) => p.id === adding)); }} onPick={(chat) => { const old = grid.panes.find((p) => p.id === adding); setAdding(""); if (old) onReplace(old, chat); else onAdd(chat); }} />}
    </div>
  );
}
