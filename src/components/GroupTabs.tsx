import { useEffect, useRef, useState } from "react";
import type { GroupInfo } from "../features/groups";
import { groupColor } from "../features/groups";

type Props = { groups: GroupInfo[]; value: string; total: number; onChange: (key: string) => void };

export function GroupTabs({ groups, value, total, onChange }: Props) {
  if (groups.length < 2) return null;
  const tab = (key: string, label: string, count: number, need = 0, work = 0) => (
    <button key={key || "all"} type="button" role="tab" aria-selected={value === key} className={`gt-tab ${value === key ? "gt-on" : ""}`} onClick={() => onChange(key)}>
      {key && <i className="gt-dot" style={{ background: groupColor(key) }} aria-hidden="true" />}
      <span className="gt-name">{label}</span>
      <span className="gt-count">{count}</span>
      {need > 0 ? <span className="gt-flag gt-need" title={`${need} need you`} /> : work > 0 ? <span className="gt-flag gt-work" title={`${work} working`} /> : null}
    </button>
  );
  return (
    <div className="gt" role="tablist" aria-label="Project groups">
      {tab("", "All", total)}
      {groups.map((g) => tab(g.key, g.label, g.count, g.need, g.work))}
    </div>
  );
}

export function GroupPicker({ groups, value, total, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (groups.length < 2) return null;
  const now = groups.find((g) => g.key === value);
  const item = (key: string, label: string, count: number, need = 0, work = 0) => (
    <button key={key || "all"} type="button" role="option" aria-selected={value === key} className={`gp-item ${value === key ? "gp-on" : ""}`} onClick={() => { onChange(key); setOpen(false); }}>
      {key ? <i className="gt-dot" style={{ background: groupColor(key) }} aria-hidden="true" /> : <i className="gt-dot gt-dot-all" aria-hidden="true" />}
      <span className="gt-name">{label}</span>
      {need > 0 ? <span className="gt-flag gt-need" title={`${need} need you`} /> : work > 0 ? <span className="gt-flag gt-work" title={`${work} working`} /> : null}
      <span className="gt-count">{count}</span>
    </button>
  );
  return (
    <div className="gp" ref={box}>
      <button type="button" className="gp-btn" aria-haspopup="listbox" aria-expanded={open} aria-label="Show one group of projects" title={now ? now.label : "All projects"} onClick={() => setOpen((o) => !o)}>
        {now ? <i className="gt-dot" style={{ background: groupColor(now.key) }} aria-hidden="true" /> : <i className="gt-dot gt-dot-all" aria-hidden="true" />}
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4.5 6 8l4-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="gp-pop" role="listbox" aria-label="Project groups">
          {item("", "All projects", total)}
          {groups.map((g) => item(g.key, g.label, g.count, g.need, g.work))}
        </div>
      )}
    </div>
  );
}
