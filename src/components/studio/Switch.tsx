import type { ReactNode } from "react";

type Props = { on: boolean; disabled?: boolean; onChange: (on: boolean) => void; children: ReactNode };

export function Switch({ on, disabled, onChange, children }: Props) {
  return (
    <label className={`st-toggle${disabled ? " st-off" : ""}`}>
      <span className="switch">
        <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span />
      </span>
      {children}
    </label>
  );
}
