import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { projectLink, projectLinks, referenceAddFolder, referenceForget, referenceList, referenceRole } from "../api";
import { chipsFor, linkedKeys, matching, roleChoices, roleTone, MAX_ROLE, type ReferenceEntry } from "../features/references";
import { NO_PROJECT } from "../features/projectOptions";
import { CheckIcon, FolderIcon, LinkIcon, PlusIcon, SearchIcon } from "./Icons";

const CHANGED = "jharoka-references";
const picks = new Map<string, string[]>();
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

  return {
    keys,
    clear: () => select([]),
    chips: chips.length > 0 && (
      <ul className="ref-chips" aria-label="Referenced projects">
        {chips.map(({ entry, state }) => (
          <li key={entry.key}>
            <button type="button" className={`ref-chip ref-chip-${state}`} disabled={state === "chat"} aria-pressed={state !== "off"} title={entry.path}
              aria-label={`${state === "on" ? "Leave out" : state === "off" ? "Include" : "Already in this chat:"} ${entry.name}`}
              onClick={() => select(state === "on" ? selected.filter((k) => k !== entry.key) : [...selected, entry.key])}>
              {state === "off" && <PlusIcon size={11} />}
              {state === "on" && <CheckIcon size={11} />}
              {entry.role && <span className={`ref-role ref-${roleTone(entry.role)}`}>{entry.role}</span>}
              <span className="ref-chip-name">{entry.name}</span>
              {state === "on" && <span className="sh-t3" aria-hidden="true">×</span>}
              {state === "chat" && <span className="sh-t3">in this chat</span>}
            </button>
          </li>
        ))}
      </ul>
    ),
    button: usable && (
      <>
        <button ref={button} type="button" className="sh-btn ref-btn" aria-haspopup="dialog" aria-expanded={open} title="Point the agent at other projects" onClick={() => setOpen((was) => !was)}>
          <LinkIcon size={13} />Reference{keys.length ? ` · ${keys.length}` : ""}
        </button>
        {open && <Picker anchor={button} project={project} entries={entries} checked={[...selected, ...inChat]} onToggle={toggle} onChanged={changed} onError={onError}
          onAdded={(key) => { if (!selected.includes(key)) select([...selected, key]); void remember(key, true); }} onClose={(refocus) => { setOpen(false); if (refocus) button.current?.focus(); }} />}
      </>
    ),
  };
}

type PickerProps = {
  anchor: React.RefObject<HTMLButtonElement | null>;
  project: string;
  entries: ReferenceEntry[];
  checked: string[];
  onToggle: (key: string) => void;
  onAdded: (key: string) => void;
  onChanged: () => void;
  onError: (m: string) => void;
  onClose: (refocus: boolean) => void;
};

function Picker({ anchor, project, entries, checked, onToggle, onAdded, onChanged, onError, onClose }: PickerProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [roleFor, setRoleFor] = useState<string | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const [adding, setAdding] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const editing = entries.find((e) => e.key === roleFor);
  const shown = matching(entries, project, query);
  const roles = roleChoices(entries, query);
  const rows = editing ? [...roles.options, ...(roles.add ? [roles.add] : []), ""] : shown.map((e) => e.key);
  const at = Math.min(active, Math.max(0, rows.length - 1));

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(WIDTH, innerWidth - 16);
    const up = r.top > innerHeight - r.bottom;
    const room = (up ? r.top : innerHeight - r.bottom) - 12;
    setPlace({ width, left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), maxHeight: Math.min(HEIGHT, room), ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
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
      if (editing) void setRole(editing.key, rows[at]); else onToggle(rows[at]);
    }
  };

  return createPortal(
    <div ref={pop} className="ss-pop ref-pop" style={place} role="dialog" aria-label={editing ? `Role for ${editing.name}` : "Reference other projects"} onKeyDown={onKeyDown}>
      <div className="ss-search">
        <SearchIcon size={13} />
        <input ref={search} value={query} maxLength={editing ? MAX_ROLE : 200} spellCheck={false} aria-label={editing ? "Search or type a role" : "Search projects"}
          placeholder={editing ? `Role for ${editing.name}: search, or type a new one` : "Search projects…"} onChange={(e) => { setQuery(e.target.value); setActive(0); }} />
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
                <button type="button" role="option" aria-selected={on} className="ref-pick" onClick={() => onToggle(e.key)}>
                  <span className={`ref-box ${on ? "ref-box-on" : ""}`}>{on && <CheckIcon size={11} />}</span>
                  <span className="ref-name">{e.name}</span>
                  <span className="ref-path" title={e.path}><bdi>{e.path}</bdi></span>
                </button>
                <button type="button" className={`ref-role ref-role-btn ref-${roleTone(e.role)}`} onClick={() => show(e.key)} aria-label={`Set the role of ${e.name}`}>{e.role || "Add role"}</button>
                {e.extra && <button type="button" className="ref-x" title="Take this folder off the list. The folder is not touched." aria-label={`Remove ${e.path} from the list`} onClick={() => referenceForget(e.key).then(() => { if (checked.includes(e.key)) onToggle(e.key); onChanged(); }).catch((err) => onError(String(err)))}>×</button>}
              </div>
            );
          })}
        </div>
      )}
      <div className="ref-foot">
        {editing
          ? <button type="button" className="sh-btn" onClick={() => show(null)}>Back</button>
          : <button type="button" className="sh-btn" disabled={adding} onClick={browse}><FolderIcon size={13} />{adding ? "Choosing…" : "Browse for a folder…"}</button>}
        <span className="sh-grow" />
        <span className="sh-s sh-t3">{editing ? "A role is set once per project" : "Name, role and path go into your message"}</span>
      </div>
    </div>,
    document.querySelector(".shell") ?? document.body,
  );
}
