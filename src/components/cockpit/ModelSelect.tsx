import { createContext, useContext, useEffect, useRef, useState } from "react";
import { EFFORTS, catalog, choiceFor, effortName, modelName, older } from "../../features/models";
import { CheckIcon } from "../Icons";
import type { ClaudeModelInfo } from "../../api";
import { usePopSide } from "../../features/popSide";

export const ModelCatalog = createContext<string[]>([]);
/** Claude Code's own model list (what its picker shows), once the app has read it. */
export const ClaudeCatalog = createContext<ClaudeModelInfo[]>([]);

const SHORT: Record<string, string> = { "": "Auto", low: "Low", medium: "Med", high: "High", xhigh: "XHigh", max: "Max" };

type Props = {
  model: string;
  picked: string;
  disabled?: boolean;
  allowDefault?: boolean;
  up?: boolean;
  label?: string;
  effort?: string;
  pickedEffort?: string;
  effortNote?: string;
  onPick: (id: string) => void;
  onEffort?: (id: string) => void;
};

export function ModelSelect({ model, picked, disabled, allowDefault, up = true, label = "Model and effort", effort = "", pickedEffort = "", effortNote, onPick, onEffort }: Props) {
  const seen = useContext(ModelCatalog);
  const listed = useContext(ClaudeCatalog);
  const main = listed.filter((m) => m.section === "main");
  // The real list when we have it; before that, a guess from the models your sessions used.
  const entries = main.length
    ? main.map((m) => ({ id: m.id, label: m.short, version: m.name.replace(m.short, "").trim(), hint: m.hint }))
    : catalog(seen).map((e) => ({ id: e.id, label: e.label, version: e.version, hint: e.hint }));
  const earlier = main.length ? listed.filter((m) => m.section === "overflow").map((m) => ({ id: m.id, name: m.name })) : older(seen);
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

  const want = picked || model;
  // A saved "opus" or a session's own id counts as the entry it stands for.
  const current = entries.some((e) => e.id === want) || earlier.some((e) => e.id === want) ? want : want ? entries.find((e) => e.id === choiceFor(want) || e.label.toLowerCase() === choiceFor(want))?.id ?? "" : "";
  const { up: openUp, maxHeight } = usePopSide(open, box, up);
  const entry = entries.find((e) => e.id === current);
  const name = entry ? `${entry.label} ${entry.version}` : model ? modelName(model) : "Default model";
  const shownEffort = pickedEffort || effort;
  return (
    <div className="mp" ref={box}>
      <button type="button" className="mp-btn" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>
        <span className="mp-name">{name}</span>
        {shownEffort && <span className="mp-eff">{effortName(shownEffort)}</span>}
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4.5 6 8l4-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className={`mp-pop ${openUp ? "mp-up" : "mp-down"}`} style={{ maxHeight }} role="dialog" aria-label={label}>
          <div className="mp-scroll">
          <p className="mp-cap">Model</p>
          <div role="radiogroup" aria-label="Model">
            {allowDefault && (
              <button type="button" role="radio" aria-checked={!current} className={`mp-opt ${!current ? "mp-opt-on" : ""}`} onClick={() => { onPick(""); setOpen(false); }}>
                <span className="mp-opt-main"><b>Default</b><span>Whatever Claude Code uses for you.</span></span>
                {!current && <CheckIcon size={14} />}
              </button>
            )}
            {entries.map((e) => (
              <button key={e.id} type="button" role="radio" aria-checked={current === e.id} className={`mp-opt ${current === e.id ? "mp-opt-on" : ""}`} onClick={() => { onPick(e.id); setOpen(false); }}>
                <span className="mp-opt-main"><b>{e.label} <i>{e.version}</i></b><span>{e.hint}</span></span>
                {current === e.id && <CheckIcon size={14} />}
              </button>
            ))}
            {earlier.length > 0 && <p className="mp-cap mp-cap-gap">Earlier versions</p>}
            {earlier.map((e) => (
              <button key={e.id} type="button" role="radio" aria-checked={current === e.id} className={`mp-opt mp-opt-slim ${current === e.id ? "mp-opt-on" : ""}`} onClick={() => { onPick(e.id); setOpen(false); }}>
                <span className="mp-opt-main"><b>{e.name}</b></span>
                {current === e.id && <CheckIcon size={14} />}
              </button>
            ))}
          </div>
          </div>
          {onEffort && <EffortBar shown={shownEffort} note={effortNote} onEffort={onEffort} />}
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
