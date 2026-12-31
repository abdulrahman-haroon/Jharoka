import { createContext, useContext, useEffect, useRef, useState } from "react";
import { EFFORTS, catalog, choiceFor, effortName, modelName, older } from "../../features/models";
import { CheckIcon, ChevronIcon } from "../Icons";
import { AgentIcon } from "../Agents";
import { getSettings, localWarm, type ClaudeModelInfo } from "../../api";
import { usePopSide } from "../../features/popSide";
import { LocalMissing } from "../LocalMissing";

export const ModelCatalog = createContext<string[]>([]);
/** Claude Code's own model list (what its picker shows), once the app has read it. */
export const ClaudeCatalog = createContext<ClaudeModelInfo[]>([]);

const SHORT: Record<string, string> = { "": "Auto", low: "Low", medium: "Med", high: "High", xhigh: "XHigh", max: "Max" };

type Props = {
  model: string;
  picked: string;
  disabled?: boolean;
  allowDefault?: boolean;
  local?: boolean;
  up?: boolean;
  label?: string;
  effort?: string;
  pickedEffort?: string;
  effortNote?: string;
  onPick: (id: string) => void;
  onEffort?: (id: string) => void;
};

function useClaudeModels() {
  const seen = useContext(ModelCatalog);
  const listed = useContext(ClaudeCatalog);
  const main = listed.filter((m) => m.section === "main");
  // The real list when we have it; before that, a guess from the models your sessions used.
  const entries = main.length
    ? main.map((m) => ({ id: m.id, label: m.short, version: m.name.replace(m.short, "").trim(), hint: m.hint }))
    : catalog(seen).map((e) => ({ id: e.id, label: e.label, version: e.version, hint: e.hint }));
  const earlier = main.length ? listed.filter((m) => m.section === "overflow").map((m) => ({ id: m.id, name: m.name })) : older(seen);
  return { entries, earlier };
}

export function useClaudeModelName() {
  const { entries, earlier } = useClaudeModels();
  return (id: string) => {
    const entry = entries.find((e) => e.id === id);
    return entry ? `${entry.label} ${entry.version}` : earlier.find((e) => e.id === id)?.name ?? modelName(id);
  };
}

export function ModelSelect({ model, picked, disabled, allowDefault, local, up = true, label = "Model and effort", effort = "", pickedEffort = "", effortNote, onPick, onEffort }: Props) {
  const { entries, earlier } = useClaudeModels();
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

  const [locals, setLocals] = useState<string[]>([]);
  useEffect(() => {
    if (open && local) getSettings().then((s) => setLocals(s.local_models ?? []), () => {});
  }, [open, local]);
  const onLocal = picked.startsWith("local:") ? picked.slice(6) : "";
  const [tab, setTab] = useState<"claude" | "local">("claude");
  const tabbed = !!local;
  const shown = tabbed ? tab : "claude";

  const want = picked || model;
  // A saved "opus" or a session's own id counts as the entry it stands for.
  const current = onLocal ? picked : entries.some((e) => e.id === want) || earlier.some((e) => e.id === want) ? want : want ? entries.find((e) => e.id === choiceFor(want) || e.label.toLowerCase() === choiceFor(want))?.id ?? "" : "";
  const { up: openUp, ...fit } = usePopSide(open, box, up);
  const entry = entries.find((e) => e.id === current);
  const name = onLocal ? `${onLocal.split("/").pop()} (local)` : entry ? `${entry.label} ${entry.version}` : model ? modelName(model) : "Default model";
  const shownEffort = pickedEffort || effort;
  const [showOld, setShowOld] = useState(false);
  const oldOpen = showOld || earlier.some((e) => e.id === current);
  const choose = (id: string) => {
    onPick(id);
    setOpen(false);
    if (id.startsWith("local:")) localWarm(id.slice(6)).catch(() => {});
  };
  const card = (id: string, title: string, version: string, hint: string, wide = false) => (
    <button key={id || "default"} type="button" role="radio" aria-checked={current === id} className={`mp-card ${wide ? "mp-card-wide" : ""} ${current === id ? "mp-card-on" : ""}`} onClick={() => choose(id)}>
      <span className="mp-card-top"><b>{title}</b>{version && <i>{version}</i>}{current === id && <CheckIcon size={13} />}</span>
      <span className="mp-card-hint">{hint}</span>
    </button>
  );
  return (
    <div className="mp" ref={box}>
      <button type="button" className="mp-btn" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={name} onClick={() => { setTab(onLocal ? "local" : "claude"); setOpen((o) => !o); }}>
        <span className="mp-name">{name}</span>
        {(shownEffort || onEffort || effortNote) && !onLocal && <span className="mp-eff">{effortName(shownEffort)}</span>}
        <ChevronIcon size={11} />
      </button>
      {open && (
        <div className={`mp-pop ${openUp ? "mp-up" : "mp-down"}`} style={fit} role="dialog" aria-label={label}>
          {tabbed ? (
            <div className="mp-seg mp-tabs" role="tablist" aria-label="Where the model runs">
              {([["claude", "Claude"], ["local", "On this computer"]] as const).map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={shown === id} className={`mp-seg-btn ${shown === id ? "mp-seg-on" : ""}`} onClick={() => setTab(id)}>{name}</button>)}
            </div>
          ) : <p className="mp-head"><AgentIcon provider="claude" size={14} />Claude model</p>}
          <div className="mp-scroll">
            {shown === "local" && !locals.length ? <LocalMissing /> : shown === "local" ? (
              <div className="mp-grid" role="radiogroup" aria-label="Local models">
                {locals.map((n) => { const [title, tag = ""] = n.split("/").pop()!.split(":"); return card(`local:${n}`, title, tag, "Runs on your computer. Nothing goes to Anthropic.", true); })}
              </div>
            ) : (<>
            <div className="mp-grid" role="radiogroup" aria-label="Model">
              {allowDefault && card("", "Default", "", "Whatever Claude Code uses for you.", true)}
              {entries.map((e) => card(e.id, e.label, e.version, e.hint))}
            </div>
            {earlier.length > 0 && (
              <>
                <button type="button" className="mp-more" aria-expanded={oldOpen} onClick={() => setShowOld(!oldOpen)}>
                  Earlier versions<span>{earlier.length}</span><ChevronIcon size={12} up={oldOpen} />
                </button>
                {oldOpen && <div className="mp-chips" role="radiogroup" aria-label="Earlier versions">
                  {earlier.map((e) => <button key={e.id} type="button" role="radio" aria-checked={current === e.id} className={`mp-chip ${current === e.id ? "mp-chip-on" : ""}`} onClick={() => choose(e.id)}>{e.name}</button>)}
                </div>}
              </>
            )}
            </>)}
          </div>
          {onEffort && shown === "claude" && !onLocal && <EffortBar shown={shownEffort} note={effortNote} onEffort={onEffort} />}
        </div>
      )}
    </div>
  );
}

/** Effort levels, pinned under a scrolling model list so they never need a scroll. `levels` are ids from EFFORTS; "" (Auto) is always there. */
export function EffortBar({ shown, note, levels, onEffort }: { shown: string; note?: string; levels?: string[]; onEffort: (id: string) => void }) {
  const list = EFFORTS.filter((f) => !f.id || !levels || levels.includes(f.id));
  return (
    <div className="mp-foot">
      <div className="mp-sep" />
      <div className="mp-eff-head">
        <p className="mp-cap">Effort</p>
        <span className="mp-eff-now">{effortName(shown)}</span>
      </div>
      <div className="mp-seg" role="radiogroup" aria-label="Effort">
        {list.map((f) => (
          <button key={f.id || "auto"} type="button" role="radio" aria-checked={shown === f.id} aria-label={f.label} title={f.label} className={`mp-seg-btn ${shown === f.id ? "mp-seg-on" : ""}`} onClick={() => onEffort(f.id)}>{SHORT[f.id] ?? f.label}</button>
        ))}
      </div>
      <p className="mp-note">{note ?? EFFORTS.find((f) => f.id === shown)?.hint}</p>
    </div>
  );
}
