import { useEffect, useState } from "react";
import { packsChecks, packsView, studioGet, studioResearch, studioSuggest, type PacksView, type StudioIdea, type StudioPlan, type StudioTool } from "../../api";
import { ROLES, costLabel, prettyName, runsCode } from "../../features/studio";

type Props = {
  project: string;
  prompt: string;
  loaded: string[] | null;
  plan: StudioPlan;
  onStart: (choice: { tools: string[]; team: string[]; stopAsking: boolean }) => void;
  onCancel: () => void;
  onStudio: () => void;
};

export function PlanCard({ project, prompt, loaded, plan: first, onStart, onCancel, onStudio }: Props) {
  const [plan, setPlan] = useState(first);
  const [team, setTeam] = useState(first.studio.team);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<PacksView["checks"]>([]);
  const [ideas, setIdeas] = useState<StudioIdea[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [stopAsking, setStopAsking] = useState(false);
  const later = loaded !== null;
  const chosen = later ? [] : plan.chosen;
  const tools = [...new Set([...chosen.map((t) => t.id), ...Object.values(picked).filter(Boolean)])];

  useEffect(() => { packsView(project).then((v) => setChecks(v.checks)).catch(() => {}); }, [project]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  const approve = (id: string, on: boolean) => {
    const ids = checks.filter((c) => (c.id === id ? on : c.approved)).map((c) => c.id);
    packsChecks(project, ids).then(() => packsView(project)).then((v) => setChecks(v.checks)).catch((e) => setError(String(e)));
  };
  const get = (tool: StudioTool) => {
    setBusy(tool.id);
    setError("");
    studioGet(tool.id).then(() => studioSuggest(prompt, loaded)).then((next) => next && setPlan(next)).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const research = () => {
    setBusy("research");
    setError("");
    studioResearch(prompt).then(setIdeas).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };

  return (
    <div className="st-overlay">
      <section className="st-plan" role="dialog" aria-modal="true" aria-labelledby="st-plan-title">
        <header>
          <h2 id="st-plan-title">{later ? "This needs something new" : "How should I do this?"}</h2>
          <p className="sh-s sh-t3 st-quote">{prompt}</p>
        </header>

        {!later && (
          <fieldset className="st-need">
            <legend className="sh-cap">Who works on it</legend>
            <div className="st-chips">
              {ROLES.map(([id, name, about]) => (
                <button key={id} type="button" className="st-chip" title={about} aria-pressed={team.includes(id)} onClick={() => setTeam(team.includes(id) ? team.filter((r) => r !== id) : [...team, id])}>{name}</button>
              ))}
            </div>
            <p className="sh-s sh-t3">
              {plan.studio.rules.trim() ? "Your rules are included. " : ""}
              {chosen.length > 0 && `Always added: ${chosen.map((t) => prettyName(t.name)).join(", ")}. `}
              <button type="button" className="sh-link sh-s" onClick={onStudio}>Change my defaults</button>
            </p>
          </fieldset>
        )}

        {plan.needs.map((need) => (
          <fieldset key={need.title} className="st-need">
            <legend className="sh-cap">{need.title}{need.options.length > 1 ? ": pick one, or none" : ""}</legend>
            {need.options.map((t) => {
              const already = t.always || chosen.some((c) => c.id === t.id);
              return (
                <div key={t.id} className="st-option">
                  <label>
                    <input type="checkbox" disabled={already || !t.ready} checked={already || picked[need.title] === t.id} onChange={(e) => setPicked({ ...picked, [need.title]: e.target.checked ? t.id : "" })} />
                    <span>
                      <b>{prettyName(t.name)}</b>
                      <span className="sh-s sh-t2 st-about" title={t.description}>{t.description}</span>
                      <span className="sh-s sh-t3">{already ? "Already on" : costLabel(t)}{runsCode(t).length > 0 && ` · adds ${runsCode(t).join(" and ")}`}</span>
                    </span>
                  </label>
                  {!t.ready && !already && <button type="button" className="sh-btn" disabled={!!busy} onClick={() => get(t)}>{busy === t.id ? "Downloading…" : "Download"}</button>}
                </div>
              );
            })}
            {need.outside.map((o) => (
              <div key={o.name} className="st-option">
                <span><b>{o.name}</b><span className="sh-s sh-t2 st-wrap">{o.about}</span></span>
                <button type="button" className="sh-btn" title={o.command} onClick={() => navigator.clipboard.writeText(o.command).catch(() => setError(o.command))}>Copy setup command</button>
              </div>
            ))}
          </fieldset>
        ))}

        {ideas && (
          <fieldset className="st-need">
            <legend className="sh-cap">Found on the web</legend>
            {ideas.length === 0 && <p className="sh-s sh-t3">Nothing better turned up.</p>}
            {ideas.map((i) => (
              <div key={i.url} className="st-option">
                <span><b>{i.name}</b><span className="sh-s sh-t2 st-wrap">{i.why}</span><span className="sh-s sh-t3 st-wrap">{i.url}</span></span>
                {i.id ? <button type="button" className="sh-btn" aria-pressed={picked.research === i.id} onClick={() => setPicked({ ...picked, research: picked.research === i.id ? "" : i.id! })}>{picked.research === i.id ? "✓ Added" : "Add"}</button>
                  : <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError(i.url))}>Copy link</button>}
              </div>
            ))}
          </fieldset>
        )}

        {!later && checks.length > 0 && (
          <fieldset className="st-need">
            <legend className="sh-cap">Check the work by running</legend>
            {checks.map((c) => (
              <label key={c.id} className="st-check">
                <input type="checkbox" checked={c.approved} onChange={(e) => approve(c.id, e.target.checked)} />
                <code>{c.command}</code>
              </label>
            ))}
            <p className="sh-s sh-t3">This runs the project's own code. Tick only what you trust.</p>
          </fieldset>
        )}

        {error && <p className="sh-s st-wrap" role="alert">{error}</p>}
        <footer>
          <button type="button" className="sh-btn" disabled={!!busy} onClick={research} title="Asks Claude to search the web. This uses some of your Claude usage.">{busy === "research" ? "Searching…" : "Research newer options"}</button>
          <label className="st-check sh-s sh-t3"><input type="checkbox" checked={stopAsking} onChange={(e) => setStopAsking(e.target.checked)} />Don't ask again</label>
          <span className="sh-grow" />
          <button type="button" className="sh-btn sh-ghost" onClick={onCancel}>Cancel</button>
          <button type="button" className="sh-btn sh-pri" autoFocus disabled={!!busy} onClick={() => onStart({ tools, team, stopAsking })}>{later ? (tools.length ? "Add and send" : "Just send") : "Start"}</button>
        </footer>
      </section>
    </div>
  );
}
