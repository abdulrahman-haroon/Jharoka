import { useState } from "react";
import { studioGet, studioResearch, studioSuggest, type StudioIdea, type StudioPlan, type StudioTool } from "../../api";
import { ROLES, costLabel, prettyName, runsCode } from "../../features/studio";

type Props = { prompt: string; plan: StudioPlan; onStart: (tools: string[], stopAsking: boolean) => void; onCancel: () => void; onStudio: () => void };

export function PlanCard({ prompt, plan: first, onStart, onCancel, onStudio }: Props) {
  const [plan, setPlan] = useState(first);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [ideas, setIdeas] = useState<StudioIdea[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [stopAsking, setStopAsking] = useState(false);
  const team = ROLES.filter(([id]) => plan.studio.team.includes(id));
  const tools = [...new Set([...plan.chosen.map((t) => t.id), ...Object.values(picked).filter(Boolean)])];

  const get = (tool: StudioTool) => {
    setBusy(tool.id);
    setError("");
    studioGet(tool.id).then(() => studioSuggest(prompt)).then((next) => next && setPlan(next)).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const research = () => {
    setBusy("research");
    setError("");
    studioResearch(prompt).then(setIdeas).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };

  return (
    <section className="st-plan sh-glass" role="dialog" aria-label="How to do this task">
      <header>
        <b>Before I start</b>
        <span className="sh-s sh-t3">This looks like a {plan.size} task.</span>
      </header>
      <div className="st-plan-team">
        {team.length === 0 && <span className="sh-s sh-t3">No team selected.</span>}
        {team.map(([id, name, about]) => <span key={id} className="st-role" title={about}>{name}</span>)}
        {plan.studio.rules.trim() && <span className="st-role">Your rules</span>}
        {plan.chosen.map((t) => <span key={t.id} className="st-role">{prettyName(t.name)}</span>)}
        <button type="button" className="sh-link sh-s" onClick={onStudio}>Change in Studio</button>
      </div>
      {plan.needs.map((need) => (
        <fieldset key={need.title} className="st-need">
          <legend className="sh-cap">{need.title}{need.options.length > 1 ? ": pick one" : ""}</legend>
          {need.options.map((t) => {
            const already = t.always || plan.chosen.some((c) => c.id === t.id);
            return (
              <div key={t.id} className="st-option">
                <label>
                  <input type="checkbox" disabled={already || !t.ready} checked={already || picked[need.title] === t.id} onChange={(e) => setPicked({ ...picked, [need.title]: e.target.checked ? t.id : "" })} />
                  <span><b>{prettyName(t.name)}</b> <span className="sh-t2">{t.description}</span><br /><span className="sh-s sh-t3">{already ? "Already on" : costLabel(t)}{runsCode(t).length > 0 && ` · adds ${runsCode(t).join(" and ")}`}</span></span>
                </label>
                {!t.ready && !already && <button type="button" className="sh-btn" disabled={!!busy} onClick={() => get(t)}>{busy === t.id ? "Downloading…" : "Download"}</button>}
              </div>
            );
          })}
          {need.outside.map((o) => (
            <div key={o.name} className="st-option">
              <span><b>{o.name}</b> <span className="sh-t2">{o.about}</span><br /><code className="sh-s">{o.command}</code></span>
              <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(o.command).catch(() => setError("Couldn't copy. Select the command instead."))}>Copy command</button>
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
              <span><b>{i.name}</b> <span className="sh-t2">{i.why}</span><br /><span className="sh-s sh-t3 st-url">{i.url}</span></span>
              {i.id ? <button type="button" className="sh-btn" disabled={!!busy} aria-pressed={picked.research === i.id} onClick={() => setPicked({ ...picked, research: picked.research === i.id ? "" : i.id! })}>{picked.research === i.id ? "✓ Added" : "Add"}</button>
                : <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError("Couldn't copy the link."))}>Copy link</button>}
            </div>
          ))}
        </fieldset>
      )}
      {error && <p className="sh-s" role="alert">{error}</p>}
      <footer>
        <button type="button" className="sh-btn" disabled={!!busy} onClick={research} title="Asks Claude to search the web. This uses some of your Claude usage.">{busy === "research" ? "Searching…" : "Research newer options"}</button>
        <label className="sh-s sh-t3"><input type="checkbox" checked={stopAsking} onChange={(e) => setStopAsking(e.target.checked)} /> Don't ask again</label>
        <span className="sh-grow" />
        <button type="button" className="sh-btn sh-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="sh-btn sh-pri" disabled={!!busy} onClick={() => onStart(tools, stopAsking)}>Start</button>
      </footer>
    </section>
  );
}
