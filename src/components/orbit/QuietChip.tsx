import { useEffect, useRef } from "react";

export type QuietGroup = { label: string; names: string[] };

type Props = { groups: QuietGroup[]; open: boolean; onToggle: () => void; onClose: () => void; onPick: (name: string) => void };

export function QuietChip({ groups, open, onToggle, onClose, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const total = groups.reduce((n, g) => n + g.names.length, 0);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open, onClose]);
  if (total === 0) return null;
  return (
    <div ref={box} className="orbit-pill-wrap">
      <button type="button" className="orbit-tool" onClick={onToggle} aria-expanded={open} aria-haspopup="menu" aria-label={`${total} quiet projects not drawn. ${open ? "Close" : "Show"} the list`}>
        {total} quiet
      </button>
      {open && (
        <div className="orbit-chip-list" role="menu" aria-label="Quiet projects">
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <div className="orbit-chip-head sh-cap">{g.label}</div>
              {g.names.map((n) => <button key={n} type="button" role="menuitem" className="orbit-chip-item" onClick={() => { onPick(n); onClose(); }}>{n}</button>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
