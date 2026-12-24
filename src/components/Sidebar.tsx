import type { ReactNode } from "react";
import type { ProjectInfo } from "../features/projects";
import { HomeIcon, PinIcon, PlusIcon, SearchIcon } from "./Icons";
import { Logo } from "./Logo";
import type { NavPage } from "./NavDrawer";

type Props = {
  pages: readonly NavPage[];
  groups: readonly string[];
  current: string;
  badges: Record<string, number | "dot" | undefined>;
  projects: ProjectInfo[];
  version: string;
  onSearch: () => void;
  onPage: (id: string) => void;
  onProject: (name: string) => void;
  onAdd: () => void;
  onWidget: () => void;
};

/** Pages that stay at the bottom, so they never scroll out of reach. */
const PINNED = "System";
const PROJECTS_SHOWN = 5;
const NOTE: Partial<Record<ProjectInfo["tone"], string>> = { need: "needs you", work: "working" };

function NavItem({ icon, label, note, current = false, onClick }: { icon: ReactNode; label: string; note?: ReactNode; current?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="side-item" aria-current={current ? "page" : undefined} onClick={onClick}>
      <span className="side-icon" aria-hidden="true">{icon}</span>
      <span className="side-label">{label}</span>
      {note}
    </button>
  );
}

export function Sidebar({ pages, groups, current, badges, projects, version, onSearch, onPage, onProject, onAdd, onWidget }: Props) {
  const badge = (id: string) => {
    const b = badges[id];
    if (!b) return null;
    return b === "dot" ? <span className="nd-dot" role="img" aria-label="needs attention" /> : <span className="side-note">{b}</span>;
  };
  const item = (p: NavPage) => (
    <NavItem
      key={p.id}
      icon={p.icon}
      label={p.label}
      note={<>{p.id === "updates" && version && <span className="side-note">v{version}</span>}{badge(p.id)}</>}
      current={current === p.id}
      onClick={() => onPage(p.id)}
    />
  );
  return (
    <aside className="side">
      <div className="side-brand"><Logo size={26} /><span>Jharoka</span></div>
      <button type="button" className="side-search" onClick={onSearch} aria-haspopup="dialog">
        <SearchIcon size={14} />
        <span className="side-label">Search</span>
        <span className="side-note">Ctrl K</span>
      </button>
      <nav className="side-scroll" aria-label="Pages and projects">
        <NavItem icon={<HomeIcon size={16} />} label="Home" current={current === "home"} onClick={() => onPage("home")} />
        {groups.filter((g) => g !== PINNED).map((g) => (
          <div key={g} className="side-group" role="group" aria-label={g}>
            <span className="side-heading">{g}</span>
            {pages.filter((p) => p.group === g && p.id !== "home").map(item)}
          </div>
        ))}
        <div className="side-group" role="group" aria-label="Projects">
          <span className="side-heading">
            Projects
            <button type="button" className="side-add" onClick={onAdd} aria-label="Add or clone a project" title="Add or clone a project"><PlusIcon size={13} /></button>
          </span>
          {projects.slice(0, PROJECTS_SHOWN).map((p) => (
            <NavItem
              key={p.name}
              icon={<span className={`sh-dot sh-${p.tone}`} />}
              label={p.name}
              note={NOTE[p.tone] && <span className="side-note">{NOTE[p.tone]}</span>}
              onClick={() => onProject(p.name)}
            />
          ))}
        </div>
      </nav>
      <div className="side-foot">
        {pages.filter((p) => p.group === PINNED).map(item)}
        <NavItem icon={<PinIcon size={16} />} label="Floating widget" onClick={onWidget} />
      </div>
    </aside>
  );
}
