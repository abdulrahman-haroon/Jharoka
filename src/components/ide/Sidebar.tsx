import { HUBS, type NavPage } from "../../features/pages";
import { PinIcon, SidebarIcon } from "../Icons";

type Props = {
  collapsed: boolean;
  onToggle: () => void;
  onFold: (folded: boolean) => void;
  pages: readonly NavPage[];
  current: string;
  badges: Record<string, number | "dot" | undefined>;
  onPage: (id: string) => void;
  onWidget: () => void;
};

const FOLD_AT = 140;

export function Sidebar({ collapsed, onToggle, onFold, pages, current, badges, onPage, onWidget }: Props) {
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => onFold(ev.clientX < FOLD_AT);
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
    onFold(e.key === "ArrowLeft");
  };
  const badge = (ids: readonly string[]) => {
    const found = ids.map((id) => badges[id]).filter(Boolean);
    const count = found.find((b) => typeof b === "number");
    if (count) return <span className="ide-badge">{count}</span>;
    return found.length ? <span className="ide-dot" role="img" aria-label="needs attention" /> : null;
  };
  const item = (hub: (typeof HUBS)[number]) => {
    const p = pages.find((x) => x.id === hub.pages[0])!;
    const here = (hub.pages as readonly string[]).includes(current);
    return (
      <button key={hub.label} type="button" className="ide-nav" aria-label={hub.label} title={hub.pages.length > 1 ? hub.pages.map((id) => pages.find((x) => x.id === id)!.label).join(", ") : p.subtitle} aria-current={here ? "page" : undefined} onClick={() => onPage(p.id)}>
        {p.icon}
        <span className="ide-nav-label">{hub.label}</span>
        {badge(hub.pages)}
      </button>
    );
  };
  return (
    <aside className="ide-side">
      <nav className="ide-side-scroll" aria-label="Pages">
        <div className="ide-nav-group">
          {HUBS.slice(0, -1).map(item)}
        </div>
      </nav>
      <div className="ide-side-foot">
        <button type="button" className="ide-nav" aria-label="Floating widget" title="Floating widget" onClick={onWidget}>
          <PinIcon size={16} />
          <span className="ide-nav-label">Floating widget</span>
        </button>
        {item(HUBS[HUBS.length - 1])}
        <button type="button" className="ide-nav" aria-expanded={!collapsed} aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"} title={collapsed ? "Expand the sidebar (Ctrl+B)" : "Collapse the sidebar (Ctrl+B)"} onClick={onToggle}>
          <SidebarIcon size={16} />
          <span className="ide-nav-label">Collapse</span>
          <kbd className="ide-nav-label">Ctrl B</kbd>
        </button>
      </div>
      <div className="ide-resize" role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" aria-valuenow={collapsed ? 48 : 180} tabIndex={0} onPointerDown={drag} onKeyDown={nudge} />
    </aside>
  );
}
