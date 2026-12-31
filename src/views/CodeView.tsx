import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { availableProjectEditors, codeBlob, codeGit, openProjectEditor, projectFile, projectFind, projectMedia, projectPreview, projectReveal, type CodeGit, type FileHit, type ProjectEditor } from "../api";
import { blobUrl, Media } from "../components/Media";
import { EditorMark } from "../components/EditorMark";
import { CodePane, type Cursor } from "../components/code/CodePane";
import { Changes, FileMark, History, Search, Tree, type Target, type View } from "../components/code/SidePanel";
import { GitBar } from "../components/GitBar";
import { ChevronIcon, CloseIcon, ClockIcon, FolderIcon, PrIcon, PushPinIcon, RefreshIcon, SearchIcon } from "../components/Icons";
import { SearchSelect } from "../components/SearchSelect";
import { arrange } from "../features/tabOrder";
import type { ProjectInfo } from "../features/projects";
import { ProjectMark } from "../components/ProjectMark";
import { Markdown } from "../features/Markdown";
import { CODE_EVENT, takeCode } from "../features/code";
import { useResize } from "../features/useResize";
import { useStored } from "../features/useStored";
import "../code.css";

type Tab = { id: string; path: string; rev?: string };
function HtmlPreview({ project, path }: { project: string; path: string }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    projectPreview(project, path).then((at) => live && setSrc(`${convertFileSrc("", "preview")}${at}/${path.split("/").map(encodeURIComponent).join("/")}`), (e) => live && setError(String(e)));
    return () => { live = false; };
  }, [project, path]);
  if (error) return <p className="code-empty">{error}</p>;
  return src ? <iframe className="code-html" sandbox="" src={src} title={`Preview of ${path}`} /> : <p className="code-empty">Loading…</p>;
}

type State = { tabs: Tab[]; active: string; preview: string; expanded: string[]; view?: View };
type Content =
  | { kind: "text"; text: string; original?: string; truncated?: boolean }
  | { kind: "media"; type: string; size: number }
  | { kind: "note"; note: string };

const EMPTY: State = { tabs: [], active: "", preview: "", expanded: [] };
const kept = new Map<string, State>();
const tabId = (path: string, rev?: string) => `${rev ?? "file"}:${path}`;
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const short = (rev: string) => (rev === "work" ? "changes" : rev.slice(0, 7));
const fresh = (project: string): State => ({ ...(kept.get(project) ?? EMPTY), view: "files" });
const VIEWS: { id: View; label: string; icon: React.ReactNode }[] = [
  { id: "files", label: "Explorer", icon: <FolderIcon size={16} /> },
  { id: "search", label: "Search", icon: <SearchIcon size={16} /> },
  { id: "changes", label: "Changes", icon: <PrIcon size={16} /> },
  { id: "history", label: "History", icon: <ClockIcon size={16} /> },
];

async function load(project: string, tab: Tab): Promise<Content> {
  if (tab.rev && tab.rev !== "work") {
    const [before, after] = await Promise.all([codeBlob(project, `${tab.rev}^`, tab.path), codeBlob(project, tab.rev, tab.path)]);
    if (before?.binary || after?.binary) return { kind: "note", note: "This file is binary or too large to compare." };
    return { kind: "text", text: after?.text ?? "", original: before?.text ?? "" };
  }
  if (tab.rev === "work") {
    const [before, now] = await Promise.all([codeBlob(project, "HEAD", tab.path).catch(() => null), projectFile(project, tab.path).catch(() => null)]);
    if (now?.media) return { kind: "media", type: now.media, size: now.size };
    if (before?.binary || now?.binary) return { kind: "note", note: "This file is binary or too large to compare." };
    return { kind: "text", text: now?.text ?? "", original: before?.text ?? "", truncated: now?.truncated };
  }
  const file = await projectFile(project, tab.path);
  if (file.media) return { kind: "media", type: file.media, size: file.size };
  if (file.binary) return { kind: "note", note: "This isn't a text file, so there is nothing to show." };
  return { kind: "text", text: file.text, truncated: file.truncated };
}

function ProjectMedia({ project, path, type, size }: { project: string; path: string; type: string; size: number }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    let url = "";
    setSrc("");
    setError("");
    projectMedia(project, path).then((data) => { if (live) setSrc((url = blobUrl(data, type))); }).catch((e) => { if (live) setError(String(e)); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [project, path, type, size]);
  if (error) return <p className="code-empty">{error}</p>;
  return src ? <div className="code-image"><Media src={src} type={type} name={path} /></div> : <p className="code-empty">Loading…</p>;
}

function QuickOpen({ project, recent, onPick, onClose }: { project: string; recent: string[]; onPick: (path: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<FileHit[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!query.trim()) { setHits(recent.map((path) => ({ path, dir: false }))); setAt(0); return; }
    let live = true;
    const t = setTimeout(() => projectFind(project, query).then((h) => { if (live) { setHits(h.filter((x) => !x.dir)); setAt(0); } }).catch(() => {}), 120);
    return () => { live = false; clearTimeout(t); };
  }, [project, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter" && hits[at]) onPick(hits[at].path);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length));
    }
  };
  return (
    <div className="code-quick-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="code-quick" role="dialog" aria-label="Go to file">
        <input className="sh-input code-input" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={key} placeholder="Go to file by name" aria-label="Go to file by name" />
        <ul>
          {hits.length === 0 && <li className="code-empty">{query.trim() ? "No file with that name." : "Type a file name."}</li>}
          {hits.map((h, i) => (
            <li key={h.path}><button type="button" ref={i === at ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined} className={`code-row ${i === at ? "code-row-on" : ""}`} onClick={() => onPick(h.path)}><FileMark name={base(h.path)} /><span className="code-name">{base(h.path)}<small>{h.path}</small></span></button></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function OpenIn({ project }: { project: string }) {
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  useEffect(() => setSaid(null), [project]);
  useEffect(() => {
    if (!said || said.bad) return;
    const timer = setTimeout(() => setSaid(null), 8000);
    return () => clearTimeout(timer);
  }, [said]);
  const [editors, setEditors] = useState<ProjectEditor[]>([]);
  const [menu, setMenu] = useState(false);
  useEffect(() => { availableProjectEditors().then(setEditors).catch(() => {}); }, []);
  const main = editors.find((e) => /^vs ?code$/i.test(e.name)) ?? editors[0];
  if (!main) return null;
  const open = (id: string) => {
    setMenu(false);
    setSaid({ text: `Opening ${editors.find((e) => e.id === id)?.name}…` });
    openProjectEditor(project, id).then((text) => setSaid({ text }), (e) => setSaid({ text: String(e), bad: true }));
  };
  return (
    <div className="code-openin" onKeyDown={(e) => { if (e.key === "Escape") setMenu(false); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false); }}>
      <button type="button" className="sh-link" onClick={() => open(main.id)}><EditorMark name={main.name} />Open in {main.name}</button>
      {editors.length > 1 && <button type="button" className="sh-link" aria-label="Open in another editor" title="Open in another editor" aria-expanded={menu} onClick={() => setMenu(!menu)}><ChevronIcon size={12} up /></button>}
      {said && !menu && (
        <div className={`code-openin-note ${said.bad ? "code-openin-bad" : ""}`} role={said.bad ? "alert" : "status"}>
          {said.text}
          <button type="button" className="sh-link" aria-label="Dismiss" title="Dismiss" onClick={() => setSaid(null)}><CloseIcon size={11} /></button>
        </div>
      )}
      {menu && (
        <div className="code-openin-menu" role="menu">
          {editors.map((e) => <button key={e.id} type="button" role="menuitem" onClick={() => open(e.id)}><EditorMark name={e.name} />{e.name}</button>)}
        </div>
      )}
    </div>
  );
}

const names = (json: string): string[] => {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function CodeView({ onAdd, infos, fallback, chat, onBack, onProject }: { onProject: (project: string, chatOpen: boolean) => void; onBack: () => void; onAdd: () => void; infos: ProjectInfo[]; fallback: string; chat: (project: string) => React.ReactNode }) {
  const projects = infos.map((p) => p.name);
  const [stored, setStored] = useStored("agentpulse.codeProject", "");
  const [first] = useState(takeCode);
  const [asked, setAsked] = useState(first?.project ?? "");
  const [canReturn, setCanReturn] = useState(!!first?.back);
  const project = [asked, stored, fallback, projects[0] ?? ""].find((p) => p && (p === asked || projects.includes(p))) ?? "";
  const [state, setState] = useState<State>(() => fresh(project));
  const [owner, setOwner] = useState(project);
  const view: View = state.view ?? "files";
  const setView = useCallback((next: View) => setState((s) => ({ ...s, view: next })), []);
  const [tree, setTree] = useStored("agentpulse.codeTree", "1");
  const [git, setGit] = useState<CodeGit | null>(null);
  const [content, setContent] = useState<{ id: string; value: Content } | null>(null);
  const [stamp, setStamp] = useState(0);
  const [menu, setMenu] = useState<{ path: string; x: number; y: number; note?: string } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.(".ide-tab-menu")) setMenu(null); };
    const events = ["pointerdown", "keydown", "wheel", "blur"] as const;
    events.forEach((n) => window.addEventListener(n, away));
    return () => events.forEach((n) => window.removeEventListener(n, away));
  }, [menu]);
  const pathMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input")) return;
    e.preventDefault();
    const row = target.closest<HTMLElement>("[data-path]");
    if (!row) return setMenu(null);
    const box = row.getBoundingClientRect();
    setMenu({ path: row.dataset.path!, x: Math.min(e.clientX || box.left, window.innerWidth - 270), y: Math.min(e.clientY || box.bottom, window.innerHeight - 90) });
  };
  const [wrap, setWrap] = useStored("agentpulse.codeWrap", "");
  const [split, setSplit] = useStored("agentpulse.codeSplit", "1");
  const [source, setSource] = useState<ReadonlySet<string>>(new Set());
  const [line, setLine] = useState<number | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [historyPath, setHistoryPath] = useState<string | null>(null);
  const [quick, setQuick] = useState(false);
  const [cursor, setCursor] = useState<Cursor>({ line: 1, column: 1, selected: 0 });
  const [language, setLanguage] = useState("");
  const [note, setNote] = useState("");
  const [width, handle] = useResize("agentpulse.codeSide", 260, 180, 520, "left");
  const recent = useRef<string[]>([]);

  useEffect(() => { if (project && project !== stored) setStored(project); }, [project, stored, setStored]);

  const [openList, setOpenList] = useStored("agentpulse.codeOpen", "[]");
  const [pinList, setPinList] = useStored("agentpulse.codePins", "[]");
  const [chatOpen, setChatOpen] = useStored("agentpulse.codeChat", window.innerWidth >= 1200 ? "1" : "");
  const [chatWidth, chatHandle] = useResize("agentpulse.codeChatWidth", 400, 320, 640, "right");
  const pins = names(pinList);
  useEffect(() => { if (project) onProject(project, !!chatOpen); }, [project, chatOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const kin = names(openList).filter((p) => projects.length === 0 || projects.includes(p));
  const opened = arrange(project && !kin.includes(project) ? [...kin, project] : kin, names(openList), pins);
  useEffect(() => { if (projects.length && opened.join("\n") !== names(openList).join("\n")) setOpenList(JSON.stringify(opened)); });
  const show = (name: string) => { setAsked(name); setStored(name); };
  const closeProject = () => {
    const at = opened.indexOf(project);
    const left = opened.filter((p) => p !== project);
    setOpenList(JSON.stringify(left));
    setPinList(JSON.stringify(pins.filter((p) => p !== project)));
    show(left[Math.min(at, left.length - 1)]);
  };
  const pinned = pins.includes(project);
  const switcher = [...opened, ...projects.filter((p) => !opened.includes(p))].map((name) => {
    const tone = infos.find((p) => p.name === name)?.tone ?? "idle";
    return { value: name, label: name, group: opened.includes(name) ? "Open" : "All projects", icon: <><ProjectMark project={name} />{(tone === "need" || tone === "work") && <span className={`sh-dot sh-${tone}`} role="img" aria-label={tone === "need" ? "needs you" : "working"} />}</> };
  });

  if (owner !== project) {
    setOwner(project);
    setState(fresh(project));
    setGit(null);
    setContent(null);
    setHistoryPath(null);
    setQuery("");
    recent.current = [];
  }
  useEffect(() => { if (owner === project) kept.set(project, state); }, [state, owner, project]);

  const tab = state.tabs.find((t) => t.id === state.active);

  const open = useCallback((target: Target, pin = false) => {
    const id = tabId(target.path, target.rev);
    setLine(target.line);
    if (!target.rev) recent.current = [target.path, ...recent.current.filter((p) => p !== target.path)].slice(0, 12);
    setState((s) => {
      const next = { id, path: target.path, rev: target.rev };
      if (s.tabs.some((t) => t.id === id)) return { ...s, active: id, preview: pin && s.preview === id ? "" : s.preview };
      const tabs = !pin && s.preview && s.tabs.some((t) => t.id === s.preview) ? s.tabs.map((t) => (t.id === s.preview ? next : t)) : [...s.tabs, next].slice(-12);
      return { ...s, tabs, active: id, preview: pin ? s.preview : id };
    });
  }, []);

  const close = useCallback((id: string) => setState((s) => {
    const at = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    return { ...s, tabs, active: s.active === id ? tabs[Math.min(at, tabs.length - 1)]?.id ?? "" : s.active, preview: s.preview === id ? "" : s.preview };
  }), []);

  const reveal = useCallback((path: string) => {
    const parts = path.split("/");
    setView("files");
    setState((s) => ({ ...s, expanded: [...new Set([...s.expanded, ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))])] }));
  }, []);

  useEffect(() => {
    const apply = (r: ReturnType<typeof takeCode>) => {
      if (!r) return;
      setAsked(r.project);
      setStored(r.project);
      setCanReturn(!!r.back);
      if (r.chat) return setChatOpen("1");
      let next = kept.get(r.project) ?? EMPTY;
      next = { ...next, view: r.changes ? "changes" : "files" };
      if (r.path) {
        const rev = r.diff ? "work" : undefined;
        const id = tabId(r.path, rev);
        const parts = r.path.split("/").slice(0, -1);
        const expanded = [...new Set([...next.expanded, ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))])];
        next = { ...next, expanded, tabs: next.tabs.some((t) => t.id === id) ? next.tabs : [...next.tabs, { id, path: r.path, rev }], active: id };
      }
      kept.set(r.project, next);
      setState(next);
      setOwner(r.project);
    };
    apply(first);
    const onAsk = () => apply(takeCode());
    window.addEventListener(CODE_EVENT, onAsk);
    return () => window.removeEventListener(CODE_EVENT, onAsk);
  }, [first, setStored]);

  useEffect(() => {
    if (!project) return;
    let live = true;
    const read = () => {
      if (document.hidden) return;
      codeGit(project).then((g) => { if (live) setGit((old) => (JSON.stringify(old) === JSON.stringify(g) ? old : g)); }).catch((e) => { if (live) setNote(String(e)); });
      if (tab) {
        load(project, tab)
          .catch((e): Content => ({ kind: "note", note: String(e) }))
          .then((value) => { if (live) setContent((old) => (old?.id === tab.id && JSON.stringify(old.value) === JSON.stringify(value) ? old : { id: tab.id, value })); });
      }
    };
    read();
    const timer = setInterval(read, 5000);
    return () => { live = false; clearInterval(timer); };
  }, [project, tab?.id, stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "p" && !e.shiftKey) setQuick(true);
      else if (key === "f" && e.shiftKey) setView("search");
      else if (key === "e" && e.shiftKey) setView("files");
      else if (key === "w" && !e.shiftKey && state.active) close(state.active);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.active, close]);

  const shown = content && tab && content.id === tab.id ? content.value : null;
  const markdown = !!tab && !tab.rev && /\.(md|markdown|mdx)$/i.test(tab.path);
  const page = !!tab && !tab.rev && /\.html?$/i.test(tab.path);
  const preview = (markdown || page) && !source.has(tab.id);
  const changed = !!tab && !tab.rev && !!git?.changes.some((c) => c.path === tab.path);
  const lines = useMemo(() => (shown?.kind === "text" ? shown.text.split("\n").length : 0), [shown]);
  const active = tab ? (tab.rev ? `${tab.rev}:${tab.path}` : tab.path) : "";

  if (!project) return <div className="code-page code-none"><p className="code-empty">No projects yet. Add a folder and its files, changes and history show here.</p><button type="button" className="sh-btn sh-pri" onClick={onAdd}>Add a project</button></div>;

  return (
    <div className="code-wrap">
    <div className="code-page" style={{ gridTemplateColumns: `44px ${width}px 4px minmax(0, 1fr)${chatOpen === "1" ? ` 4px ${chatWidth}px` : ""}` }}>
      <nav className="code-activity" aria-label="Code views">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" className={view === v.id ? "code-activity-on" : ""} aria-pressed={view === v.id} title={v.label} aria-label={v.label} onClick={() => setView(v.id)}>
            {v.icon}
            {v.id === "changes" && !!git?.changes.length && <small>{git.changes.length > 99 ? "99+" : git.changes.length}</small>}
          </button>
        ))}
      </nav>
      <aside className="code-side" onContextMenu={pathMenu}>
        <div className="code-switch">
          <SearchSelect label="Project" className="code-project" value={project} onChange={show} options={switcher} />
          <button type="button" className="sh-icon-btn" aria-pressed={pinned} title={pinned ? "Unpin this project" : "Pin this project to the top of the list"} aria-label={pinned ? "Unpin project" : "Pin project"} onClick={() => setPinList(JSON.stringify(pinned ? pins.filter((p) => p !== project) : [...pins, project]))}><PushPinIcon size={14} /></button>
          {opened.length > 1 && <button type="button" className="sh-icon-btn" title="Close this project" aria-label="Close project" onClick={closeProject}><CloseIcon size={12} /></button>}
        </div>
        <div className="code-side-head">
          <span>{VIEWS.find((v) => v.id === view)!.label}</span>
          <span className="sh-grow" />
          <button type="button" className="sh-icon-btn" title="Refresh" aria-label="Refresh" onClick={() => setStamp((n) => n + 1)}><RefreshIcon size={14} /></button>
          {(view === "changes" || view === "history") && (
            <span className="code-seg">
              <button type="button" aria-pressed={tree === "1"} onClick={() => setTree("1")}>Tree</button>
              <button type="button" aria-pressed={tree !== "1"} onClick={() => setTree("")}>List</button>
            </span>
          )}
          {view === "files" && state.expanded.length > 0 && <button type="button" className="sh-link" onClick={() => setState((s) => ({ ...s, expanded: [] }))}>Collapse all</button>}
        </div>
        <div className="code-side-body">
          {view === "files" && <Tree key={project} project={project} expanded={new Set(state.expanded)} active={active} changes={git?.changes ?? []} stamp={stamp} onOpen={open} onToggle={(dir) => setState((s) => ({ ...s, expanded: s.expanded.includes(dir) ? s.expanded.filter((d) => d !== dir) : [...s.expanded, dir] }))} />}
          {view === "search" && <Search key={project} project={project} query={query} onQuery={setQuery} onOpen={open} />}
          {view === "changes" && <GitBar key={project} project={project} stamp={git} onDone={() => setStamp((n) => n + 1)} />}
          {view === "changes" && <Changes git={git} tree={tree === "1"} active={active} onOpen={open} />}
          {view === "history" && git && <History key={project} project={project} path={historyPath} git={git} tree={tree === "1"} active={active} onClearPath={() => setHistoryPath(null)} onOpen={open} onDone={() => setStamp((n) => n + 1)} />}
        </div>
      </aside>
      {menu && (
        <div className="ide-tab-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.note ? <p role="alert">{menu.note}</p> : (
            <>
              <button type="button" role="menuitem" autoFocus onClick={() => projectReveal(project, menu.path).then(() => setMenu(null), (e) => setMenu({ ...menu, note: String(e) }))}>Reveal in File Explorer</button>
              <button type="button" role="menuitem" onClick={() => navigator.clipboard.writeText(menu.path).then(() => setMenu(null), () => setMenu({ ...menu, note: "Couldn't copy the path." }))}>Copy relative path</button>
            </>
          )}
        </div>
      )}
      <div className="code-grip" {...handle} aria-label="Resize the explorer" />
      <section className="code-main">
        <div className="code-tabs" role="tablist" aria-label="Open files" onContextMenu={pathMenu}>
          {state.tabs.map((t) => (
            <div key={t.id} className={`code-tab ${t.id === state.active ? "code-tab-on" : ""} ${t.id === state.preview ? "code-tab-preview" : ""}`} data-path={t.path} onAuxClick={(e) => { if (e.button === 1) close(t.id); }}>
              <button type="button" role="tab" aria-selected={t.id === state.active} title={t.path} onClick={() => open(t)} onDoubleClick={() => open(t, true)}>
                <FileMark name={base(t.path)} />
                <span>{base(t.path)}{t.rev ? ` (${short(t.rev)})` : ""}</span>
              </button>
              <button type="button" className="code-tab-close" aria-label={`Close ${base(t.path)}`} onClick={() => close(t.id)}><CloseIcon size={11} /></button>
            </div>
          ))}
          <button type="button" className="sh-icon-btn code-chat-toggle" aria-pressed={chatOpen === "1"} aria-label={chatOpen === "1" ? "Hide chat" : "Show chat"} title={chatOpen === "1" ? "Hide chat" : "Show chat"} onClick={() => setChatOpen(chatOpen === "1" ? "" : "1")}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" />{chatOpen === "1" && <path d="M15 4h3.5a2.5 2.5 0 0 1 2.5 2.5v11a2.5 2.5 0 0 1-2.5 2.5H15z" fill="currentColor" />}</svg></button>
        </div>
        {tab && (
          <div className="code-crumbs">
            <nav aria-label="Path">
              {tab.path.split("/").map((part, i, all) => (
                <button key={i} type="button" title="Show in the explorer" onClick={() => reveal(all.slice(0, Math.min(i + 1, all.length - 1)).join("/") || part)}>{part}</button>
              ))}
            </nav>
            {(markdown || page) && (
              <span className="code-seg">
                <button type="button" aria-pressed={preview} onClick={() => setSource((s) => { const n = new Set(s); n.delete(tab.id); return n; })}>Preview</button>
                <button type="button" aria-pressed={!preview} onClick={() => setSource((s) => new Set(s).add(tab.id))}>Source</button>
              </span>
            )}
            {tab.rev && (
              <span className="code-seg">
                <button type="button" aria-pressed={split === "1"} onClick={() => setSplit("1")}>Side by side</button>
                <button type="button" aria-pressed={split !== "1"} onClick={() => setSplit("")}>Inline</button>
              </span>
            )}
            {changed && <button type="button" className="code-act" onClick={() => open({ path: tab.path, rev: "work" }, true)}>See changes</button>}
            {tab.rev && <button type="button" className="code-act" onClick={() => open({ path: tab.path }, true)}>Open file</button>}
            {git?.repo && <button type="button" className="code-act" onClick={() => { setHistoryPath(tab.path); setView("history"); }}>File history</button>}
            {!preview && shown?.kind === "text" && <button type="button" className="code-act" aria-pressed={wrap === "1"} onClick={() => setWrap(wrap === "1" ? "" : "1")}>Wrap</button>}
            {!tab.rev && <button type="button" className="code-act" title="Show this file in File Explorer" onClick={() => projectReveal(project, tab.path).catch((e) => setNote(String(e)))}>Show in folder</button>}
            <button type="button" className="code-act" onClick={() => navigator.clipboard.writeText(tab.path).then(() => setNote("Path copied."), () => setNote("Couldn't copy."))}>Copy path</button>
          </div>
        )}
        <div className="code-body">
          {!tab && (
            <div className="code-welcome">
              <p>Pick a file to read it. Nothing here can change your files.</p>
              <dl>
                <div><dt><kbd>Ctrl</kbd> <kbd>P</kbd></dt><dd>Go to file</dd></div>
                <div><dt><kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>F</kbd></dt><dd>Search in files</dd></div>
                <div><dt><kbd>Ctrl</kbd> <kbd>F</kbd></dt><dd>Find in this file</dd></div>
                <div><dt><kbd>Ctrl</kbd> <kbd>W</kbd></dt><dd>Close file</dd></div>
              </dl>
            </div>
          )}
          {tab && !shown && <p className="code-empty">Loading…</p>}
          {shown?.kind === "note" && <p className="code-empty">{shown.note}</p>}
          {shown?.kind === "media" && <ProjectMedia key={tab!.id} project={project} path={tab!.path} type={shown.type} size={shown.size} />}
          {shown?.kind === "text" && preview && markdown && <div className="code-preview"><Markdown text={shown.text} /></div>}
          {shown?.kind === "text" && preview && page && <HtmlPreview key={`${tab!.id}:${stamp}`} project={project} path={tab!.path} />}
          {shown?.kind === "text" && !preview && <CodePane key={tab!.id} path={tab!.path} text={shown.text} original={shown.original} sideBySide={split === "1"} wrap={wrap === "1"} line={line} onCursor={setCursor} onLanguage={setLanguage} />}
        </div>
        <footer className="code-status-bar">
          {git?.repo && <span title="Current branch"><PrIcon size={12} /> {git.branch || "detached"}</span>}
          {shown?.kind === "text" && !preview && <span>Ln {cursor.line}, Col {cursor.column}{cursor.selected ? ` (${cursor.selected} selected)` : ""}</span>}
          {shown?.kind === "text" && <span>{lines} lines{shown.truncated ? " · first 512 KB only" : ""}</span>}
          <span className="sh-grow" />
          <span role="status">{note}</span>
          {shown?.kind === "text" && <span>{language}</span>}
          <span>Read only</span>
          {canReturn && <button type="button" className="sh-link" onClick={onBack}>← Back to the chat</button>}
          <OpenIn project={project} />
        </footer>
      </section>
      {chatOpen === "1" && <>
        <div className="code-grip" {...chatHandle} aria-label="Resize the chat" />
        <div className="code-chat">{chat(project)}</div>
      </>}
      {quick && <QuickOpen project={project} recent={recent.current} onClose={() => setQuick(false)} onPick={(path) => { setQuick(false); open({ path }, true); }} />}
    </div>
    </div>
  );
}
