import { useEffect, useState } from "react";
import { packsChecks, packsView, studioExists, studioGet, studioResearch, studioSuggest, type PacksView, type StudioIdea, type StudioPlan, type StudioTool, type StudioVerdict } from "../../api";
import { tokens as short } from "../../format";
import { ROLES, costLabel, prettyName, runsCode } from "../../features/studio";

const VERDICTS = { exists: "This already exists", partly: "Partly exists already", new: "Nothing like it found" };

export type Choice = { tools: string[]; team: string[]; stopAsking: boolean; plain: boolean };

type Props = {
  context: number;
  project: string;
  prompt: string;
  loaded: string[] | null;
  plan: StudioPlan;
  onStart: (choice: Choice) => void;
  onCancel: () => void;
  onStudio: () => void;
};

export function PlanCard({ context, project, prompt, loaded, plan: first, onStart, onCancel, onStudio }: Props) {
  const [plan, setPlan] = useState(first);
  const [team, setTeam] = useState(first.studio.team);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<PacksView["checks"]>([]);
  const [ideas, setIdeas] = useState<StudioIdea[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [stopAsking, setStopAsking] = useState(false);
  const [verdict, setVerdict] = useState<StudioVerdict | null>(null);
  const later = loaded !== null;
  const chosen = later ? [] : plan.chosen;
  const tools = [...new Set([...chosen.map((t) => t.id), ...Object.values(picked).filter(Boolean)])];

  useEffect(() => { packsView(project).then((v) => setChecks(v.checks)).catch(() => {}); }, [project]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  const known = [...chosen, ...plan.needs.flatMap((n) => n.options)];
  const added = tools.map((id) => known.find((t) => t.id === id)).filter((t) => t && !t.always) as StudioTool[];
  const extra = added.reduce((sum, t) => sum + (t.tokens ?? 0), later ? 0 : plan.base_tokens);
  const unmeasured = added.filter((t) => t.tokens == null).length;

  const check = () => {
    setBusy("exists");
    setError("");
    studioExists(prompt).then(setVerdict).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const finish = (choice: Partial<Choice>) => onStart({ tools, team, stopAsking, plain: false, ...choice });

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
          <h2 id="st-plan-title">{!later ? "How should I do this?" : plan.needs.length ? "This needs something new" : "Before I send this"}</h2>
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

        {verdict && (
          <fieldset className="st-need">
            <legend className="sh-cap">{VERDICTS[verdict.verdict]}</legend>
            <p className="sh-s">{verdict.summary}</p>
            {verdict.found.map((i) => (
              <div key={i.url} className="st-option">
                <span><b>{i.name}</b><span className="sh-s sh-t2 st-wrap">{i.why}</span><span className="sh-s sh-t3 st-wrap">{i.url}</span></span>
                <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError(i.url))}>Copy link</button>
              </div>
            ))}
            {verdict.questions.length > 0 && <ul className="st-questions sh-s">{verdict.questions.map((q) => <li key={q}>{q}</li>)}</ul>}
          </fieldset>
        )}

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
        <p className="st-info sh-s" role="status">
          {later
            ? added.length
              ? `Adds about ${extra.toLocaleString("en-US")} tokens. The chat restarts to load it and rereads ${context ? `about ${short(context)} tokens` : "its history"}.`
              : "Nothing extra is added to this chat."
            : `Your setup adds about ${extra.toLocaleString("en-US")} tokens to this chat.`}
          {unmeasured > 0 && ` ${unmeasured} of the tools ${unmeasured === 1 ? "has" : "have"} no measured cost, so it will be more.`}
        </p>
        <div className="st-ask">
          <button type="button" className="sh-btn" disabled={!!busy} onClick={check}>{busy === "exists" ? "Checking…" : "Does this already exist?"}</button>
          <button type="button" className="sh-btn" disabled={!!busy} onClick={research}>{busy === "research" ? "Searching…" : "Find newer tools"}</button>
          <span className="sh-s sh-t3">Both search the web with your own Claude usage.</span>
        </div>
        <footer>
          <label className="st-check sh-s sh-t3"><input type="checkbox" checked={stopAsking} onChange={(e) => setStopAsking(e.target.checked)} />Don't ask again</label>
          <span className="sh-grow" />
          <button type="button" className="sh-btn sh-ghost" onClick={onCancel}>Cancel</button>
          {!later && <button type="button" className="sh-btn" onClick={() => finish({ tools: [], plain: true })} title="Sends only your words: no rules, team or tools.">Plain</button>}
          {!later && <button type="button" className="sh-btn" onClick={() => finish({ tools: chosen.map((t) => t.id), team: plan.studio.team })} title="Uses your saved defaults and ignores the choices above.">Skip</button>}
          <button type="button" className="sh-btn sh-pri" autoFocus disabled={!!busy} onClick={() => finish({})}>{later ? (added.length ? "Add and send" : "Send") : "Start"}</button>
        </footer>
      </section>
    </div>
  );
}
