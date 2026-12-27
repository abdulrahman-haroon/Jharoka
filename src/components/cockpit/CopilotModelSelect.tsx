import { Fragment, useEffect, useRef, useState } from "react";
import { CheckIcon, ChevronIcon, SearchIcon } from "../Icons";
import { AgentIcon } from "../Agents";
import { EffortBar } from "./ModelSelect";
import { effortName } from "../../features/models";
import { usePopSide } from "../../features/popSide";
import { copilotModels, type CopilotModelInfo } from "../../api";

let cached: CopilotModelInfo[] | null = null;

type Option = { id: string; label: string; hint: string; vendor?: string };

type Props = {
  value: string;
  /** Model names seen in earlier Copilot chats. */
  seen: string[];
  /** Set for a chat that already ran: the "" choice means "keep what it used" and names it. */
  was?: string;
  up?: boolean;
  onPick: (id: string) => void;
  effort?: string;
  onEffort?: (id: string) => void;
};

// The list is Copilot's own (read from its cache); ids seen only in logs may be refused.
export function CopilotModelSelect({ value, seen, was, up = true, onPick, effort = "", onEffort }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [catalog, setCatalog] = useState<CopilotModelInfo[]>(cached ?? []);
  useEffect(() => { if (!cached) copilotModels().then((m) => { cached = m; setCatalog(m); }).catch(() => {}); }, []);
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
    ...[...catalog].sort((x, y) => x.vendor.localeCompare(y.vendor) || y.name.localeCompare(x.name, undefined, { numeric: true })).map((m) => ({ id: m.id, label: m.name, hint: `${m.vendor} · ${m.id}`, vendor: m.vendor })),
    ...[...new Set([value, ...seen])].filter((m) => m && m !== "copilot" && m !== "fusion" && m !== "auto" && !catalog.some((c) => c.id === m)).map((m) => ({ id: m, label: m, hint: "Seen in your earlier chats. Copilot may refuse it." })),
  ];
  const levels = catalog.find((c) => c.id === value)?.efforts ?? [];
  const pick = (o: Option) => {
    // An effort the new model doesn't offer would make Copilot refuse to start.
    const next = catalog.find((c) => c.id === o.id)?.efforts ?? [];
    if (effort && !next.includes(effort)) onEffort?.("");
    onPick(o.id);
    setOpen(false);
  };
  const { up: openUp, maxHeight } = usePopSide(open, box, up);
  const now = options.find((o) => o.id === value) ?? options[0];
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((o) => `${o.label} ${o.vendor ?? ""}`.toLowerCase().includes(needle)) : options;
  return (
    <div className="mp" ref={box}>
      <button type="button" className="mp-btn" aria-haspopup="dialog" aria-expanded={open} aria-label="Copilot model" onClick={() => { setQuery(""); setOpen((o) => !o); }}>
        <span className="mp-name">{now.label}</span>
        {levels.includes(effort) && <span className="mp-eff">{effortName(effort)}</span>}
        <ChevronIcon size={11} />
      </button>
      {open && (
        <div className={`mp-pop ${openUp ? "mp-up" : "mp-down"}`} style={{ maxHeight }} role="dialog" aria-label="Copilot model">
          <p className="mp-head"><AgentIcon provider="copilot" size={14} />Copilot model</p>
          <div className="mp-search"><SearchIcon size={13} /><input autoFocus aria-label="Search Copilot models" placeholder="Type to search" value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (shown[0]) pick(shown[0]); } }} /></div>
          <div className="mp-scroll" role="radiogroup" aria-label="Model">
            {shown.length === 0 && <p className="mp-note">No match</p>}
            {shown.map((o, i) => (
              <Fragment key={o.id || "keep"}>
                {o.vendor && o.vendor !== shown[i - 1]?.vendor && <p className="mp-grp">{o.vendor}</p>}
                <button type="button" role="radio" aria-checked={now.id === o.id} title={o.hint} className={`mp-row ${now.id === o.id ? "mp-row-on" : ""}`} onClick={() => pick(o)}>
                  <span>{o.label}</span>
                  {now.id === o.id && <CheckIcon size={13} />}
                </button>
              </Fragment>
            ))}
          </div>
          {onEffort && (levels.length
            ? <EffortBar shown={levels.includes(effort) ? effort : ""} levels={levels} note={effort ? undefined : "Whatever Copilot picks for this model."} onEffort={onEffort} />
            : <div className="mp-foot"><div className="mp-sep" /><p className="mp-note">Pick a specific model to set its effort.</p></div>)}
        </div>
      )}
    </div>
  );
}
