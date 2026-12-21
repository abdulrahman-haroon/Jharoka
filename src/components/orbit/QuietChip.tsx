import { useEffect, useRef } from "react";

type Props = { label: string; names: string[]; open: boolean; onToggle: () => void; onClose: () => void; onPick: (name: string) => void };

export function QuietChip({ label, names, open, onToggle, onClose, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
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
  return (
    <div ref={box} className="orbit-pill-wrap">
      <button type="button" className="orbit-pill" onClick={onToggle} aria-expanded={open} aria-haspopup="menu" aria-label={`${label}: ${names.length} quiet projects. ${open ? "Close" : "Show"} the list`}>
        {label} · +{names.length} quiet
      </button>
      {open && (
        <div className="orbit-chip-list" role="menu" aria-label={`Quiet projects in ${label}`}>
          {names.map((n) => <button key={n} type="button" role="menuitem" className="orbit-chip-item" onClick={() => { onPick(n); onClose(); }}>{n}</button>)}
        </div>
      )}
    </div>
  );
}
