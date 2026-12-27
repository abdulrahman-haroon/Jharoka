import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getSettings, githubStats, openGithub, searchConversations, sessionHistory, type SessionRow } from "../api";
import { search, type Entry } from "../features/palette";
import type { ProjectInfo } from "../features/projects";
import type { NavPage } from "../features/pages";
import { FolderIcon, ListIcon, PinIcon, PlusIcon, PrIcon, SearchIcon, SidebarIcon } from "./Icons";

type Item = Entry & { icon: ReactNode; hint: string; run: () => void };

type Props = {
  onClose: () => void;
  pages: readonly NavPage[];
  projects: ProjectInfo[];
  onPage: (id: string) => void;
  onProject: (name: string) => void;
  onChat: (row: SessionRow) => void;
  onAdd: () => void;
  onWidget: () => void;
  onSidebar: () => void;
};

const GROUPS = ["Actions", "Projects", "Chats", "In conversations", "Repositories", "Pages"] as const;
const MIN_DEEP_QUERY = 3;

export function Palette({ onClose, pages, projects, onPage, onProject, onChat, onAdd, onWidget, onSidebar }: Props) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [repos, setRepos] = useState<string[]>([]);
  const [found, setFound] = useState<{ id: string; snippet: string }[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [returnTo] = useState(() => document.activeElement);

  useEffect(() => {
    field.current?.focus();
    sessionHistory().then((all) => setRows([...all].sort((a, b) => b.last_active.localeCompare(a.last_active)))).catch(() => {});
    getSettings().then((s) => (s.github.enabled ? githubStats(false).then((g) => setRepos(g.repos.map((r) => r.repo))) : undefined)).catch(() => {});
    return () => { if (returnTo instanceof HTMLElement) returnTo.focus(); };
  }, [returnTo]);

  const q = query.trim();
  useEffect(() => {
    setFound([]);
    if (q.length < MIN_DEEP_QUERY) return;
    let stale = false;
    const timer = setTimeout(() => searchConversations(q).then((hits) => { if (!stale) setFound(hits); }).catch(() => {}), 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [q]);

  const entries = useMemo<Item[]>(() => {
    const action = (id: string, title: string, sub: string, words: string, icon: ReactNode, run: () => void): Item => ({ id, group: "Actions", title, sub, words, icon, hint: sub, run });
    const chat = (row: SessionRow, group: string, sub: string, words: string): Item => ({
      id: `${group}:${row.id}`, group, title: row.marks.name || row.title, sub, words, icon: <ListIcon size={16} />,
      hint: `Open this chat in ${row.project}`, run: () => onChat(row),
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return [
      action("new-project", "New project", "Describe an idea and set up a repo", "create start", <PlusIcon size={16} />, () => onPage("start")),
      action("add-project", "Add or clone a project", "Use a folder or a GitHub repository", "create open folder git", <FolderIcon size={16} />, onAdd),
      action("widget", "Floating widget", "Show or hide it", "window pin", <PinIcon size={16} />, onWidget),
      action("sidebar", "Toggle sidebar", "Ctrl+B", "hide show navigation", <SidebarIcon size={16} />, onSidebar),
      ...projects.map((p): Item => ({ id: `project:${p.name}`, group: "Projects", title: p.name, sub: p.sub, icon: <span className={`sh-dot sh-${p.tone}`} />, hint: "Open this project in the Workspace", run: () => onProject(p.name) })),
      ...rows.map((r) => chat(r, "Chats", r.project, `${r.provider} ${r.last_prompt} ${r.marks.tags.join(" ")}`)),
      ...repos.map((repo): Item => ({ id: `repo:${repo}`, group: "Repositories", title: repo, sub: "GitHub", icon: <PrIcon size={16} />, hint: "Open on github.com in your browser", run: () => { openGithub(`https://github.com/${repo}`).catch(() => {}); } })),
      ...pages.map((p): Item => ({ id: `page:${p.id}`, group: "Pages", title: p.label, sub: p.subtitle, icon: p.icon, hint: p.subtitle, run: () => onPage(p.id) })),
      ...found.flatMap((hit) => {
        const row = byId.get(hit.id);
        return row ? [chat(row, "In conversations", hit.snippet, `${q} ${hit.snippet}`)] : [];
      }),
    ];
  }, [rows, repos, found, projects, pages, q, onPage, onProject, onChat, onAdd, onWidget, onSidebar]);

  const hits = useMemo(() => search(entries, q, GROUPS), [entries, q]);
  const active = Math.min(at, Math.max(0, hits.length - 1));

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (item: Item) => {
    onClose();
    item.run();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter" && hits[active]) choose(hits[active]);
    else if (e.key === "ArrowDown") setAt(hits.length ? (active + 1) % hits.length : 0);
    else if (e.key === "ArrowUp") setAt(hits.length ? (active - 1 + hits.length) % hits.length : 0);
    else if (e.key !== "Tab") return;
    e.preventDefault();
  };

  return (
    <div className="pal-layer" onKeyDown={onKeyDown}>
      <div className="nd-scrim" onClick={onClose} aria-hidden="true" />
      <div className="pal" role="dialog" aria-modal="true" aria-label="Search">
        <div className="pal-search">
          <SearchIcon size={18} />
          <input
            ref={field}
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setAt(0); }}
            placeholder="Search projects, chats, repositories and pages"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={hits[active] ? `pal-${active}` : undefined}
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div ref={list} id="pal-list" className="pal-list" role="listbox" aria-label="Results">
          {hits.map((item, i) => (
            <div key={item.id}>
              {item.group !== hits[i - 1]?.group && <div className="sh-cap pal-cap">{item.group}</div>}
              <button type="button" id={`pal-${i}`} role="option" tabIndex={-1} aria-selected={i === active} className="pal-item" onMouseMove={() => setAt(i)} onClick={() => choose(item)}>
                <span className="pal-icon" aria-hidden="true">{item.icon}</span>
                <span className="pal-title">{item.title}</span>
                <span className="pal-sub">{item.sub}</span>
              </button>
            </div>
          ))}
          {hits.length === 0 && <p className="pal-empty">Nothing matches “{q}”.</p>}
        </div>
        <div className="pal-foot">
          <span className="pal-hint">{hits[active]?.hint}</span>
          <span><kbd>↑</kbd><kbd>↓</kbd> move <kbd>Enter</kbd> open</span>
        </div>
      </div>
    </div>
  );
}
