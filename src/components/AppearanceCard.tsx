import { useState } from "react";
import { getMode, getReduceMotion, getScheme, SCHEMES, setMode, setReduceMotion, setScheme, type Mode, type SchemeId } from "../theme";
import { CheckIcon } from "./Icons";

const MODES: [Mode, string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];

export function AppearanceCard() {
  const [scheme, setSchemeState] = useState<SchemeId>(getScheme);
  const [mode, setModeState] = useState<Mode>(getMode);
  const [still, setStill] = useState(getReduceMotion);

  return (
    <section className="card">
      <div className="card-head"><h2 className="card-title">Appearance</h2></div>
      <div className="appearance">
        <div>
          <span className="field-label">Theme</span>
          <div className="filters" role="group" aria-label="Light or dark">
            {MODES.map(([id, label]) => (
              <button key={id} type="button" className={`seg ${mode === id ? "seg-on" : ""}`} aria-pressed={mode === id} onClick={() => { setMode(id); setModeState(id); }}>{label}</button>
            ))}
          </div>
        </div>
        <div>
          <span className="field-label">Color</span>
          <div className="swatches" role="radiogroup" aria-label="Color scheme">
            {SCHEMES.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={scheme === s.id} className={`swatch ${scheme === s.id ? "swatch-on" : ""}`} onClick={() => { setScheme(s.id); setSchemeState(s.id); }}>
                <span className="swatch-dot" style={{ background: s.swatch }}>{scheme === s.id && <CheckIcon size={13} />}</span>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="field-label">Motion</span>
          <label className="check-row">
            <input type="checkbox" checked={still} onChange={(e) => { setReduceMotion(e.target.checked); setStill(e.target.checked); }} />
            Turn animations off
          </label>
          <span className="field-hint">Jharoka's animations follow this setting only. They don't depend on Windows' animation effects.</span>
        </div>
      </div>
    </section>
  );
}
