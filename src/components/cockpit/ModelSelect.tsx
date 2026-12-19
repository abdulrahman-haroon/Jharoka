import { createContext, useContext, useEffect, useRef, useState } from "react";
import { EFFORTS, catalog, choiceFor, effortName, modelName } from "../../features/models";
import { CheckIcon } from "../Icons";

export const ModelCatalog = createContext<string[]>([]);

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
  const entries = catalog(seen);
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

  const current = picked || choiceFor(model);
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
        <div className={`mp-pop ${up ? "mp-up" : "mp-down"}`} role="dialog" aria-label={label}>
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
          </div>
          {onEffort && (
            <>
              <div className="mp-sep" />
              <div className="mp-eff-head">
                <p className="mp-cap">Effort</p>
                <span className="mp-eff-now">{effortName(shownEffort) === "Auto" ? "Auto" : effortName(shownEffort)}</span>
              </div>
              <div className="mp-seg" role="radiogroup" aria-label="Effort">
                {EFFORTS.map((f) => (
                  <button key={f.id || "auto"} type="button" role="radio" aria-checked={shownEffort === f.id} aria-label={f.label} title={f.label} className={`mp-seg-btn ${shownEffort === f.id ? "mp-seg-on" : ""}`} onClick={() => onEffort(f.id)}>{SHORT[f.id] ?? f.label}</button>
                ))}
              </div>
              <p className="mp-note">{effortNote ?? EFFORTS.find((f) => f.id === shownEffort)?.hint}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
