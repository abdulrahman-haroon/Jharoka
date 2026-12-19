import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectInfo } from "../features/projects";
import { CloseIcon, HomeIcon, PinIcon, SearchIcon } from "./Icons";

export type NavPage = { id: string; group: string; label: string; icon: ReactNode; subtitle: string };

type Props = {
  open: boolean;
  onClose: () => void;
  pages: readonly NavPage[];
  groups: readonly string[];
  current: string;
  badges: Record<string, number | "dot" | undefined>;
  projects: ProjectInfo[];
  onPage: (id: string) => void;
  onProject: (name: string) => void;
  onWidget: () => void;
};

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function NavDrawer({ open, onClose, pages, groups, current, badges, projects, onPage, onProject, onWidget }: Props) {
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const returnTo = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    setQuery("");
    requestAnimationFrame(() => search.current?.focus());
    return () => { if (returnTo.current instanceof HTMLElement) returnTo.current.focus(); };
  }, [open]);

  const q = query.trim().toLowerCase();
  const pageHits = useMemo(() => pages.filter((p) => !q || p.label.toLowerCase().includes(q) || p.subtitle.toLowerCase().includes(q)), [pages, q]);
  const projectHits = useMemo(() => projects.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, q ? 12 : 5), [projects, q]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (e.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (pageHits[0]) onPage(pageHits[0].id);
      else if (projectHits[0]) onProject(projectHits[0].name);
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      panel.current?.querySelector<HTMLElement>(".nd-item")?.focus();
    }
  };
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>(".nd-item") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? at + 1 : at - 1;
    if (next < 0) search.current?.focus();
    else items[Math.min(next, items.length - 1)].focus();
  };

  const projectBlock = projectHits.length > 0 && (
    <div className="nd-group" role="group" aria-label="Projects">
      <span className="sh-cap">Projects</span>
      {projectHits.map((p) => (
        <button key={p.name} type="button" className="nd-item" onClick={() => onProject(p.name)}>
          <span className={`sh-dot sh-${p.tone}`} aria-hidden="true" />
          <span className="nd-label">{p.name}</span>
          <span className="nd-sub">{p.sub}</span>
        </button>
      ))}
    </div>
  );

  const badge = (id: string) => {
    const b = badges[id];
    if (!b) return null;
    return b === "dot" ? <span className="nd-dot" aria-label="needs attention" /> : <span className="nd-count">{b}</span>;
  };

  return (
    <div className="nd-layer" onKeyDown={onKeyDown}>
      <div className="nd-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="nd-panel" role="dialog" aria-modal="true" aria-label="Go to">
        <div className="nd-search">
          <SearchIcon size={14} />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Search pages and projects"
            aria-label="Search pages and projects"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
          <button type="button" className="sh-icon-btn" onClick={onClose} aria-label="Close menu"><CloseIcon size={14} /></button>
        </div>
        <button type="button" className={`nd-item nd-home ${current === "home" ? "nd-on" : ""}`} aria-current={current === "home" ? "page" : undefined} onClick={() => onPage("home")}>
          <span className="nd-icon" aria-hidden="true"><HomeIcon size={16} /></span>
          <span className="nd-label">Home</span>
          <span className="nd-sub">All projects and agents</span>
          {badge("home")}
        </button>
        <div className="nd-scroll" onKeyDown={onListKey}>
          {q && projectBlock}
          {groups.map((group) => {
            const items = pageHits.filter((p) => p.group === group && p.id !== "home");
            if (items.length === 0) return null;
            return (
              <div key={group} className="nd-group" role="group" aria-label={group}>
                <span className="sh-cap">{group}</span>
                {items.map((p) => (
                  <button key={p.id} type="button" className={`nd-item ${current === p.id ? "nd-on" : ""}`} aria-current={current === p.id ? "page" : undefined} onClick={() => onPage(p.id)}>
                    <span className="nd-icon" aria-hidden="true">{p.icon}</span>
                    <span className="nd-label">{p.label}</span>
                    {badge(p.id)}
                  </button>
                ))}
              </div>
            );
          })}
          {!q && projectBlock}
          {!q && (
            <div className="nd-group" role="group" aria-label="Windows">
              <span className="sh-cap">Windows</span>
              <button type="button" className="nd-item" onClick={() => { onWidget(); onClose(); }}>
                <span className="nd-icon" aria-hidden="true"><PinIcon size={16} /></span>
                <span className="nd-label">Floating widget</span>
                <span className="nd-sub">Show or hide</span>
              </button>
            </div>
          )}
          {q && pageHits.length === 0 && projectHits.length === 0 && <p className="nd-empty">Nothing matches “{query}”.</p>}
        </div>
        <div className="nd-foot"><kbd>Ctrl</kbd> <kbd>K</kbd> opens this menu anywhere</div>
      </div>
    </div>
  );
}
