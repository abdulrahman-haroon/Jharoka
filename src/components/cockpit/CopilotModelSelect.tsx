import { useEffect, useRef, useState } from "react";
import { CheckIcon } from "../Icons";

type Option = { id: string; label: string; hint: string };

type Props = {
  value: string;
  /** Model names seen in earlier Copilot chats. */
  seen: string[];
  /** Set for a chat that already ran: the "" choice means "keep what it used" and names it. */
  was?: string;
  up?: boolean;
  onPick: (id: string) => void;
};

// Only `fusion` and `auto` are known to be accepted by `copilot --model`; names from logs may be refused.
export function CopilotModelSelect({ value, seen, was, up = true, onPick }: Props) {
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

  const options: Option[] = [
    ...(was !== undefined ? [{ id: "", label: was ? `Same as before` : "Copilot's default", hint: was ? `Copilot's own default again (this chat used ${was}).` : "Whatever Copilot uses for you." }] : []),
    { id: "fusion", label: "Copilot Fusion", hint: "Picks or combines the best models for your task." },
    { id: "auto", label: "Auto", hint: "Copilot picks one model." },
    ...[...new Set([value, ...seen])].filter((m) => m && m !== "copilot" && m !== "fusion" && m !== "auto").map((m) => ({ id: m, label: m, hint: "Seen in your earlier chats. Copilot may refuse it." })),
  ];
  const now = options.find((o) => o.id === value) ?? options[0];
  return (
    <div className="mp" ref={box}>
      <button type="button" className="mp-btn" aria-haspopup="dialog" aria-expanded={open} aria-label="Copilot model" onClick={() => setOpen((o) => !o)}>
        <span className="mp-name">{now.label}</span>
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4.5 6 8l4-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className={`mp-pop ${up ? "mp-up" : "mp-down"}`} role="dialog" aria-label="Copilot model">
          <p className="mp-cap">Model</p>
          <div role="radiogroup" aria-label="Model">
            {options.map((o) => (
              <button key={o.id || "keep"} type="button" role="radio" aria-checked={now.id === o.id} className={`mp-opt ${now.id === o.id ? "mp-opt-on" : ""}`} onClick={() => { onPick(o.id); setOpen(false); }}>
                <span className="mp-opt-main"><b>{o.label}</b><span>{o.hint}</span></span>
                {now.id === o.id && <CheckIcon size={14} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
