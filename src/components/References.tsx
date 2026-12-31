import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { projectLink, projectLinks, referenceAddFolder, referenceForget, referenceList, referenceRole } from "../api";
import { chipsFor, linkedKeys, matching, roleChoices, roleTone, MAX_ROLE, type ReferenceEntry } from "../features/references";
import { NO_PROJECT } from "../features/projectOptions";
import { initials } from "../features/projectMark";
import { ArrowLeftIcon, CheckIcon, FolderIcon, LinkIcon, SearchIcon } from "./Icons";

const CHANGED = "jharoka-references";
const picks = new Map<string, string[]>();
const STACK = 3;
const WIDTH = 520;
const HEIGHT = 380;

export function useReferences(store: string, project: string, inChat: readonly string[], onError: (m: string) => void) {
  const [entries, setEntries] = useState<ReferenceEntry[]>([]);
  const [remembered, setRemembered] = useState<string[]>([]);
  const [chosen, setChosen] = useState(() => ({ store, keys: picks.get(store) ?? [] }));
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const usable = !!project && project !== NO_PROJECT;
  const selected = chosen.store === store ? chosen.keys : picks.get(store) ?? [];
  const select = useCallback((keys: string[]) => { picks.set(store, keys); setChosen({ store, keys }); }, [store]);

  const load = useCallback(() => {
    if (!usable) return;
    projectLinks()
      .then((links) => {
        const keys = linkedKeys(links, project);
        setRemembered(keys);
        if (keys.length || open || inChat.length) return referenceList().then(setEntries);
      })
      .catch((e) => onError(String(e)));
  }, [project, usable, open, inChat.join("|")]);
  useEffect(load, [load]);
  useEffect(() => {
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);

  const chips = usable ? chipsFor(entries, remembered, project, selected, inChat) : [];
  const keys = chips.filter((c) => c.state === "on").map((c) => c.entry.key);
  const changed = () => window.dispatchEvent(new Event(CHANGED));
  const remember = (key: string, on: boolean) => projectLink(project, key, on).then(changed).catch((e) => onError(String(e)));
  const toggle = (key: string) => {
    const on = !selected.includes(key) && !inChat.includes(key);
    select(on ? [...selected, key] : selected.filter((k) => k !== key));
    void remember(key, on);
  };

  const sent = chips.filter((c) => c.state !== "off").map((c) => c.entry);
  const saved = chips.length - sent.length;
  const names = (sent.length ? sent : chips.map((c) => c.entry)).map((e) => (e.role ? `${e.name} (${e.role})` : e.name));
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const label = sent.length ? count(sent.length, "reference") : saved ? count(saved, "saved reference") : "Reference";

  return {
    keys,
    clear: () => select([]),
    button: usable && (
      <>
        <button ref={button} type="button" className={`sh-btn ref-btn ${!sent.length && saved ? "ref-btn-saved" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={label}
          title={names.length ? names.join("\n") : "Point the agent at other projects"} onClick={() => setOpen((was) => !was)}>
          {sent.length ? (
            <span className="ref-stack" aria-hidden="true">
              {sent.slice(0, STACK).map((e) => <span key={e.key} className="ref-av">{initials(e.name)}</span>)}
              {sent.length > STACK && <span className="ref-av">+{sent.length - STACK}</span>}
            </span>
          ) : <LinkIcon size={13} />}
          {sent.length > 0 && <span className="ref-narrow"><LinkIcon size={13} /></span>}
          <span className="ref-label">{label}</span>
          {sent.length > 0 && <span className="ref-num" aria-hidden="true">{sent.length}</span>}
        </button>
        {open && <Picker anchor={button} project={project} entries={entries} selected={selected} inChat={inChat} remembered={remembered} onToggle={toggle} onClear={() => select([])} onChanged={changed} onError={onError}
          onAdded={(key) => { if (!selected.includes(key)) select([...selected, key]); void remember(key, true); }} onClose={(refocus) => { setOpen(false); if (refocus) button.current?.focus(); }} />}
      </>
    ),
  };
}

type PickerProps = {
  anchor: React.RefObject<HTMLButtonElement | null>;
  project: string;
  entries: ReferenceEntry[];
  selected: string[];
  inChat: readonly string[];
  remembered: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
  onAdded: (key: string) => void;
  onChanged: () => void;
  onError: (m: string) => void;
  onClose: (refocus: boolean) => void;
};

function Picker({ anchor, project, entries, selected, inChat, remembered, onToggle, onClear, onAdded, onChanged, onError, onClose }: PickerProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [roleFor, setRoleFor] = useState<string | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const [adding, setAdding] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const editing = entries.find((e) => e.key === roleFor);
  const checked = [...selected, ...inChat];
  const [first] = useState(() => ({ checked: checked.map((k) => k.toLowerCase()), saved: remembered.map((k) => k.toLowerCase()) }));
  const rank = (key: string) => (first.checked.includes(key.toLowerCase()) ? 0 : first.saved.includes(key.toLowerCase()) ? 1 : 2);
  const shown = matching(entries, project, query).sort((a, b) => rank(a.key) - rank(b.key));
  const roles = roleChoices(entries, query);
  const rows = editing ? [...roles.options, ...(roles.add ? [roles.add] : []), ""] : shown.map((e) => e.key);
  const at = Math.min(active, Math.max(0, rows.length - 1));

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(WIDTH, innerWidth - 16);
    const up = r.top > innerHeight - r.bottom;
    const room = (up ? r.top : innerHeight - r.bottom) - 12;
    setPlace({ width, left: Math.max(8, Math.min(r.right - width, innerWidth - width - 8)), maxHeight: Math.min(HEIGHT, room), ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, []);
  useEffect(() => { search.current?.focus(); }, [roleFor]);
  useEffect(() => {
    const outside = (e: Event) => {
      const node = e.target as Node;
      if (!pop.current?.contains(node) && !anchor.current?.contains(node)) onClose(false);
    };
    const resize = () => onClose(false);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", resize);
    };
  }, []);
  useEffect(() => { pop.current?.querySelector(".ss-active")?.scrollIntoView({ block: "nearest" }); }, [at, roleFor]);

  const show = (key: string | null) => { setRoleFor(key); setQuery(""); setActive(0); };
  const setRole = (key: string, role: string) => referenceRole(key, role).then(() => { onChanged(); show(null); }).catch((e) => onError(String(e)));
  const browse = () => {
    setAdding(true);
    referenceAddFolder()
      .then((key) => { if (key && key.toLowerCase() !== project.toLowerCase()) { onAdded(key); setQuery(""); } })
      .catch((e) => onError(String(e)))
      .finally(() => setAdding(false));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (editing) show(null); else onClose(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setActive((at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === "Enter" && e.target === search.current) {
      e.preventDefault();
      if (rows[at] === undefined) return;
      if (editing) void setRole(editing.key, rows[at]); else if (!inChat.includes(rows[at])) onToggle(rows[at]);
    }
  };

  return createPortal(
    <div ref={pop} className="ss-pop ref-pop" style={place} role="dialog" aria-label={editing ? `Role for ${editing.name}` : "Reference other projects"} onKeyDown={onKeyDown}>
      {editing && (
        <header className="ref-head">
          <button type="button" className="sh-icon-btn" onClick={() => show(null)} aria-label="Back to the project list" title="Back"><ArrowLeftIcon size={14} /></button>
          <span className="ref-av ref-av-big" aria-hidden="true">{initials(editing.name)}</span>
          <span className="ref-head-text">
            <span className="ref-name">Role for {editing.name}</span>
            <span className="ref-path" title={editing.path}><bdi>{editing.path}</bdi></span>
          </span>
          <span className={`ref-role ref-${roleTone(editing.role)}`}>{editing.role || "No role yet"}</span>
        </header>
      )}
      <div className="ss-search">
        <SearchIcon size={13} />
        <input ref={search} value={query} maxLength={editing ? MAX_ROLE : 200} spellCheck={false} aria-label={editing ? "Search or type a role" : "Search projects"}
          placeholder={editing ? "Search, or type a new role" : "Search projects…"} onChange={(e) => { setQuery(e.target.value); setActive(0); }} />
      </div>
      {editing ? (
        <div className="ss-list" role="listbox" aria-label="Roles">
          {rows.map((role, i) => (
            <button key={role || "none"} type="button" role="option" aria-selected={role === editing.role} className={`ss-option ${i === at ? "ss-active" : ""}`} onPointerMove={() => setActive(i)} onClick={() => void setRole(editing.key, role)}>
              <span className={`ss-value ${role ? "" : "sh-t3"}`}>{role === "" ? "No role" : role === roles.add ? `Add “${role}”` : role}</span>
              {role === editing.role && <CheckIcon size={12} />}
            </button>
          ))}
        </div>
      ) : (
        <div className="ss-list" role="listbox" aria-label="Projects" aria-multiselectable="true">
          {shown.length === 0 && <p className="ss-none">{entries.length > 1 ? "No match" : "No other projects yet. Add a folder below."}</p>}
          {shown.map((e, i) => {
            const on = checked.includes(e.key);
            return (
              <div key={e.key} className={`ref-row ${i === at ? "ss-active" : ""}`} onPointerMove={() => setActive(i)}>
                <button type="button" role="option" aria-selected={on} className="ref-pick" disabled={inChat.includes(e.key)} onClick={() => onToggle(e.key)}>
                  <span className={`ref-box ${on ? "ref-box-on" : ""}`}>{on && <CheckIcon size={11} />}</span>
                  <span className="ref-name">{e.name}</span>
                  <span className="ref-path" title={e.path}><bdi>{e.path}</bdi></span>
                </button>
                {inChat.includes(e.key) && <span className="ref-sent sh-t3">in this chat</span>}
                <button type="button" className={`ref-role ref-role-btn ref-${roleTone(e.role)}`} onClick={() => show(e.key)} aria-label={`Set the role of ${e.name}`}>{e.role || "Add role"}</button>
                {e.extra && <button type="button" className="ref-x" title="Take this folder off the list. The folder is not touched." aria-label={`Remove ${e.path} from the list`} onClick={() => referenceForget(e.key).then(() => { if (checked.includes(e.key)) onToggle(e.key); onChanged(); }).catch((err) => onError(String(err)))}>×</button>}
              </div>
            );
          })}
        </div>
      )}
      <div className="ref-foot">
        {!editing && <button type="button" className="sh-btn" disabled={adding} onClick={browse}><FolderIcon size={13} />{adding ? "Choosing…" : "Browse for a folder…"}</button>}
        <span className="sh-grow" />
        {!editing && selected.some((k) => !inChat.includes(k)) && <button type="button" className="sh-btn sh-ghost" onClick={onClear}>Clear</button>}
        <span className="sh-s sh-t3">{editing ? "A role is set once per project and shown everywhere" : "Name, role and path go into your message"}</span>
      </div>
    </div>,
    document.querySelector(".shell") ?? document.body,
  );
}
