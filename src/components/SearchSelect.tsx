import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronIcon, CheckIcon, SearchIcon } from "./Icons";

export type Option = { value: string; label: string; group?: string; icon?: ReactNode };

type Props = { value: string; options: Option[]; onChange: (value: string) => void; label: string; className?: string; id?: string; placeholder?: string; icon?: ReactNode };

export const repoOptions = (repos: string[]): Option[] =>
  repos
    .map((value) => ({ value, label: value.slice(value.indexOf("/") + 1), group: value.slice(0, value.indexOf("/")) }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));

const SEARCH_FROM = 7;
const HEIGHT = 320;

export function SearchSelect({ value, options, onChange, label, className = "select", id, placeholder = "Choose…", icon }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<React.CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = options.find((o) => o.value === value);
  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((o) => `${o.label} ${o.group ?? ""}`.toLowerCase().includes(needle)) : options;
  const searchable = options.length >= SEARCH_FROM;

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const show = () => {
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (next: string) => {
    onChange(next);
    close();
  };

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 260), innerWidth - 16);
    const below = innerHeight - r.bottom - 12;
    const up = below < Math.min(HEIGHT, 200) && r.top > below;
    setPlace({ width, left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), maxHeight: Math.min(HEIGHT, up ? r.top - 12 : below), ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const at = e.target as Node;
      if (!pop.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    const resize = () => setOpen(false);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", resize);
    };
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (shown.length ? (i + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) pick(shown[active].value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") close(false);
  };

  return (
    <>
      <button ref={button} id={id} type="button" className={`ss-btn ${className}`} aria-haspopup="listbox" aria-expanded={open} aria-label={icon ? label : `${label}: ${current?.label ?? placeholder}`} title={icon ? label : undefined} onClick={() => (open ? close() : show())} onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); show(); } }}>
        {icon ?? <>
          {current?.icon}
          <span className="ss-value">{current?.label ?? placeholder}</span>
          <ChevronIcon size={12} />
        </>}
      </button>
      {open && createPortal(
        <div ref={pop} className="ss-pop" style={place} onKeyDown={onKey}>
          {searchable && (
            <div className="ss-search">
              <SearchIcon size={13} />
              <input autoFocus role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined} aria-label={`Search ${label.toLowerCase()}`} placeholder="Type to search" value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} spellCheck={false} />
            </div>
          )}
          <div id={listId} className="ss-list" role="listbox" aria-label={label} tabIndex={searchable ? undefined : -1} ref={(el) => { if (!searchable) el?.focus(); }}>
            {shown.length === 0 && <p className="ss-none">No match</p>}
            {shown.map((o, i) => (
              <div key={o.value} role="presentation">
                {o.group && o.group !== shown[i - 1]?.group && <div className="ss-group" role="presentation">{o.group}</div>}
                <button id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={o.value === value} className={`ss-option ${i === active ? "ss-active" : ""}`} onPointerMove={() => setActive(i)} onClick={() => pick(o.value)}>
                  {o.icon}
                  <span className="ss-value">{o.label}</span>
                  {o.value === value && <CheckIcon size={12} />}
                </button>
              </div>
            ))}
          </div>
        </div>,
        document.querySelector(".shell") ?? document.body,
      )}
    </>
  );
}
