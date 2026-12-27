import { GROUPS, type NavPage } from "../../features/pages";
import { PinIcon, SidebarIcon } from "../Icons";

type Props = {
  collapsed: boolean;
  onToggle: () => void;
  width: number;
  onResize: (width: number) => void;
  pages: readonly NavPage[];
  current: string;
  badges: Record<string, number | "dot" | undefined>;
  version: string;
  onPage: (id: string) => void;
  onWidget: () => void;
};

const FOOT = ["updates", "setup"];

export function Sidebar({ collapsed, onToggle, width, onResize, pages, current, badges, version, onPage, onWidget }: Props) {
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => onResize(ev.clientX);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  const nudge = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    onResize(collapsed ? (e.key === "ArrowRight" ? width : 0) : width + (e.key === "ArrowRight" ? 24 : -24));
  };
  const badge = (id: string) => {
    const b = badges[id];
    if (!b) return null;
    return b === "dot" ? <span className="ide-dot" role="img" aria-label="needs attention" /> : <span className="ide-badge">{b}</span>;
  };
  const item = (p: NavPage) => (
    <button key={p.id} type="button" className="ide-nav" aria-label={p.label} title={p.id === "updates" && version ? `${p.label}, v${version}` : p.subtitle} aria-current={current === p.id ? "page" : undefined} onClick={() => onPage(p.id)}>
      {p.icon}
      <span className="ide-nav-label">{p.label}</span>
      {badge(p.id)}
    </button>
  );
  return (
    <aside className="ide-side">
      <nav className="ide-side-scroll" aria-label="Pages">
        {GROUPS.filter((g) => g !== "System").map((g) => (
          <div key={g} className="ide-nav-group">
            {pages.filter((p) => p.group === g).map(item)}
          </div>
        ))}
      </nav>
      <div className="ide-side-foot">
        <button type="button" className="ide-nav" aria-label="Floating widget" title="Floating widget" onClick={onWidget}>
          <PinIcon size={16} />
          <span className="ide-nav-label">Floating widget</span>
        </button>
        {FOOT.flatMap((id) => pages.find((p) => p.id === id) ?? []).map(item)}
        <button type="button" className="ide-nav" aria-expanded={!collapsed} aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"} title={collapsed ? "Expand the sidebar (Ctrl+B)" : "Collapse the sidebar (Ctrl+B)"} onClick={onToggle}>
          <SidebarIcon size={16} />
          <span className="ide-nav-label">Collapse</span>
          <kbd className="ide-nav-label">Ctrl B</kbd>
        </button>
      </div>
      <div className="ide-resize" role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" aria-valuenow={collapsed ? 48 : width} tabIndex={0} onPointerDown={drag} onKeyDown={nudge} />
    </aside>
  );
}
