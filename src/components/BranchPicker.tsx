import { useEffect, useRef, useState } from "react";
import { CheckIcon, ChevronIcon, PlusIcon, PrIcon } from "./Icons";

type Props = { current: string; branches: string[]; local: string[]; fetching: boolean; disabled: boolean; onOpen: () => void; onSwitch: (name: string) => void; onCreate: (name: string) => void };

export function BranchPicker({ current, branches, local, fetching, disabled, onOpen, onSwitch, onCreate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);

  const wanted = query.trim();
  const shown = branches.filter((b) => b.toLowerCase().includes(wanted.toLowerCase()));
  const groups = [["On this computer", shown.filter((b) => local.includes(b))], ["Only on GitHub", shown.filter((b) => !local.includes(b))]] as const;
  const fresh = !!wanted && !branches.includes(wanted);
  const close = () => { setOpen(false); setQuery(""); };
  const pick = (name: string) => { close(); if (name !== current) onSwitch(name); };
  const create = () => { close(); onCreate(wanted); };

  return (
    <div className="git-picker" ref={box} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <button type="button" className="git-branch" aria-expanded={open} aria-label={`Branch: ${current || "detached"}`} title={current} disabled={disabled} onClick={() => { if (!open) onOpen(); setOpen(!open); }}>
        <PrIcon size={14} />
        <span>{current || "detached"}</span>
        <ChevronIcon size={12} up={open} />
      </button>
      {open && (
        <div className="git-menu">
          <input className="sh-input" autoFocus value={query} spellCheck={false} placeholder="Find or create a branch" aria-label="Find or create a branch" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { if (shown.length) pick(shown[0]); else if (fresh) create(); } }} />
          <div className="git-menu-list">
            {groups.map(([title, names]) => names.length > 0 && (
              <div key={title}>
                <h4>{title}</h4>
                {names.map((name) => (
                  <button key={name} type="button" title={name} aria-current={name === current || undefined} onClick={() => pick(name)}>
                    <span>
                      {name.slice(name.lastIndexOf("/") + 1)}
                      {name.includes("/") && <small>{name.slice(0, name.lastIndexOf("/"))}</small>}
                    </span>
                    {name === current && <CheckIcon size={12} />}
                  </button>
                ))}
              </div>
            ))}
            {shown.length === 0 && <p>No branch with that name.</p>}
          </div>
          {fresh
            ? <button type="button" className="git-menu-new" onClick={create}><PlusIcon size={13} /><span>Create <b>{wanted}</b> from {current}</span></button>
            : <p className="git-menu-note" role="status">{fetching ? "Getting the latest branches…" : "Type a new name to create a branch."}</p>}
        </div>
      )}
    </div>
  );
}
