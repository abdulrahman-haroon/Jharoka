import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { packsChecks, packsView, studioExists, studioGet, studioImprove, studioResearch, studioSuggest, type PacksView, type StudioBetter, type StudioIdea, type StudioPlan, type StudioTool, type StudioVerdict } from "../../api";
import { tokens as short } from "../../format";
import { ROLES, costLabel, installsLabel, prettyName, runsCode } from "../../features/studio";

const VERDICTS = { exists: "This already exists", partly: "Partly exists already", new: "Nothing like it found" };
const WRITERS = [["haiku", "Haiku", "Fastest and cheapest"], ["sonnet", "Sonnet", "Balanced"], ["opus", "Opus", "Most thorough, costs more"]] as const;
const WRITER_KEY = "agentpulse.improveModel";

type Draft = { better: StudioBetter; text: string; off: string[] };
const drafts = new Map<string, Draft>();

export type Choice = { tools: string[]; team: string[]; plain: boolean; text?: string };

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

type RowProps = { name: string; line?: string; meta: string; checked: boolean; disabled?: boolean; onChange: () => void; children?: ReactNode };

function Row({ name, line, meta, checked, disabled, onChange, children }: RowProps) {
  return (
    <div className="st-option">
      <label>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
        <span>
          <b>{prettyName(name)}</b>
          {line && <span className="sh-s sh-t2 st-about" title={line}>{line}</span>}
          <span className="sh-s sh-t3">{meta}</span>
        </span>
      </label>
      {children}
    </div>
  );
}

const about = (t: StudioTool) => [installsLabel(t.installs), t.always ? "on in Claude" : costLabel(t), ...(runsCode(t).length ? [`adds ${runsCode(t).join(" and ")}`] : []), ...(t.ready || t.always ? [] : ["will be fetched"])].join(" · ");

export function PlanCard({ context, project, prompt, loaded, plan: first, onStart, onCancel, onStudio }: Props) {
  const key = `${project}\n${prompt}`;
  const saved = drafts.get(key);
  const dialog = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState(first);
  const [team, setTeam] = useState(first.studio.team);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [dropped, setDropped] = useState<string[]>([]);
  const [checks, setChecks] = useState<PacksView["checks"]>([]);
  const [ideas, setIdeas] = useState<StudioIdea[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [verdict, setVerdict] = useState<StudioVerdict | null>(null);
  const [writer, setWriter] = useState(() => localStorage.getItem(WRITER_KEY) ?? "sonnet");
  const [better, setBetter] = useState<StudioBetter | null>(saved?.better ?? null);
  const [text, setText] = useState(saved?.text ?? "");
  const [off, setOff] = useState<string[]>(saved?.off ?? []);
  const later = loaded !== null;
  const defaults = later ? [] : plan.chosen;
  const chosen = defaults.filter((t) => !dropped.includes(t.id));
  const picks = (better?.tools ?? []).filter((p) => !defaults.some((t) => t.id === p.tool?.id));
  const inChat = (t: StudioTool) => !!loaded && (loaded.includes(t.name) || plan.studio.tools.includes(t.id));
  const wanted = picks.filter((t) => !off.includes(t.name) && t.tool && !t.tool.always && !inChat(t.tool)).map((t) => t.tool!);
  const tools = [...new Set([...chosen.map((t) => t.id), ...Object.values(picked).filter(Boolean), ...wanted.map((t) => t.id)])];
  const missing = wanted.filter((t) => !t.ready);

  useEffect(() => { packsView(project).then((v) => setChecks(v.checks)).catch(() => {}); }, [project]);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (better) drafts.set(key, { better, text, off }); else drafts.delete(key); }, [key, better, text, off]);

  const known = [...chosen, ...plan.needs.flatMap((n) => n.options), ...wanted];
  const added = tools.map((id) => known.find((t) => t.id === id)).filter((t) => t && !t.always) as StudioTool[];
  const extra = added.reduce((sum, t) => sum + (t.tokens ?? 0), later ? 0 : plan.base_tokens);
  const unmeasured = added.filter((t) => t.tokens == null).length;

  const check = () => {
    setBusy("exists");
    setError("");
    studioExists(prompt).then(setVerdict).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const finish = (choice: Partial<Choice>) => {
    drafts.delete(key);
    onStart({ tools, team, plain: false, ...choice });
  };

  const improve = () => {
    setBusy("improve");
    setError("");
    localStorage.setItem(WRITER_KEY, writer);
    studioImprove(project, prompt, writer).then((b) => {
      setBetter(b);
      setOff([]);
      setPicked({});
      setText([b.prompt, ...b.tools.map((t) => `- ${t.line}`)].join("\n"));
    }).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const toggle = (name: string, line: string) => {
    const on = off.includes(name);
    setOff(on ? off.filter((n) => n !== name) : [...off, name]);
    setText(on ? `${text}\n- ${line}` : text.replace(`\n- ${line}`, ""));
  };
  const useBetter = async () => {
    setError("");
    try {
      for (const t of missing) {
        setBusy(`Fetching ${prettyName(t.name)}…`);
        await studioGet(t.id);
      }
      finish({ text: text.trim() });
    } catch (e) {
      setError(String(e));
      setBusy("");
    }
  };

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

  const listed = picks.length + defaults.length + (better ? 0 : plan.needs.length);
  const models = (
    <div className="sh-switch" role="group" aria-label="Model that writes the prompt">
      {WRITERS.map(([id, label, hint]) => <button key={id} type="button" title={hint} aria-pressed={writer === id} disabled={!!busy} onClick={() => setWriter(id)}>{label}</button>)}
    </div>
  );

  return (
    <dialog ref={dialog} className="st-plan" aria-labelledby="st-plan-title" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <header>
        <div>
          <h2 id="st-plan-title">{!later ? "How should I do this?" : plan.needs.length ? "This needs something new" : "Before I send this"}</h2>
          <p className="sh-s sh-t3 st-quote">{project} · “{prompt}”</p>
        </div>
        <button type="button" className="sh-btn sh-ghost" aria-label="Close" onClick={onCancel}>✕</button>
      </header>

      <div className="st-body">
        <div className="st-col">
          {better ? (
            <fieldset className="st-need">
              <legend className="sh-cap">Better prompt, edit anything</legend>
              <textarea className="st-better" aria-label="Better prompt" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="st-ask">
                {models}
                <button type="button" className="sh-btn" disabled={!!busy} onClick={improve}>{busy === "improve" ? "Writing…" : "Write it again"}</button>
                <span className="sh-s sh-t3">Used about {short(better.used_tokens)} tokens</span>
              </div>
              {better.questions.length > 0 && (
                <div className="st-hint sh-s"><b>Add to the prompt if you know:</b><ul className="st-questions">{better.questions.map((q) => <li key={q}>{q}</li>)}</ul></div>
              )}
              {better.words.length > 0 && (
                <dl className="st-words sh-s">{better.words.map((w) => <div key={w.term}><dt>{w.term}</dt><dd className="sh-t3">{w.meaning}</dd></div>)}</dl>
              )}
            </fieldset>
          ) : (
            <div className="st-start">
              <b>Make it a stronger prompt</b>
              <p className="sh-s sh-t2">Adds the right technical words and tools for this project. You see it before anything is sent.</p>
              <span className="sh-cap">Written by</span>
              {models}
              <button type="button" className="sh-btn sh-pri" disabled={!!busy} onClick={improve}>{busy === "improve" ? "Writing a better prompt…" : "✦ Improve my prompt"}</button>
              <span className="sh-s sh-t3">One small call on your own Claude usage.</span>
            </div>
          )}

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
        </div>

        <div className="st-col">
          <fieldset className="st-need">
            <legend className="sh-cap">Tools</legend>
            {defaults.map((t) => (
              <Row key={t.id} name={t.name} line={t.description} meta={`Your default · ${about(t)}`} disabled={t.always} checked={t.always || !dropped.includes(t.id)}
                onChange={() => setDropped(dropped.includes(t.id) ? dropped.filter((d) => d !== t.id) : [...dropped, t.id])} />
            ))}
            {picks.map(({ name, line, tool, outside }) => (
              <Row key={name} name={name} line={line} meta={outside ? "Outside service: your own sign-in, costs credits" : inChat(tool!) ? `${installsLabel(tool!.installs)} · already in this chat` : about(tool!)} checked={!off.includes(name)} onChange={() => toggle(name, line)}>
                {outside && <button type="button" className="sh-btn" title={outside.command} onClick={() => navigator.clipboard.writeText(outside.command).catch(() => setError(outside.command))}>Copy setup</button>}
              </Row>
            ))}
            {!better && plan.needs.map((need) => (
              <Fragment key={need.title}>
                <span className="sh-s sh-t3">{need.title}{need.options.length > 1 ? ": pick one, or none" : ""}</span>
                {need.options.filter((t) => !defaults.some((d) => d.id === t.id)).map((t) => (
                  <Row key={t.id} name={t.name} line={t.description} meta={about(t)} disabled={t.always || !t.ready} checked={t.always || picked[need.title] === t.id}
                    onChange={() => setPicked({ ...picked, [need.title]: picked[need.title] === t.id ? "" : t.id })}>
                    {!t.ready && !t.always && <button type="button" className="sh-btn" disabled={!!busy} onClick={() => get(t)}>{busy === t.id ? "Downloading…" : "Download"}</button>}
                  </Row>
                ))}
                {need.outside.map((o) => (
                  <div key={o.name} className="st-option">
                    <span><b>{o.name}</b><span className="sh-s sh-t2 st-wrap">{o.about}</span></span>
                    <button type="button" className="sh-btn" title={o.command} onClick={() => navigator.clipboard.writeText(o.command).catch(() => setError(o.command))}>Copy setup</button>
                  </div>
                ))}
              </Fragment>
            ))}
            {ideas?.map((i) => (
              <div key={i.url} className="st-option">
                <span><b>{i.name}</b><span className="sh-s sh-t2 st-wrap">{i.why}</span><span className="sh-s sh-t3 st-wrap">{i.url}</span></span>
                {i.id ? <button type="button" className="sh-btn" aria-pressed={picked.research === i.id} onClick={() => setPicked({ ...picked, research: picked.research === i.id ? "" : i.id! })}>{picked.research === i.id ? "✓ Added" : "Add"}</button>
                  : <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError(i.url))}>Copy link</button>}
              </div>
            ))}
            {ideas?.length === 0 && <p className="sh-s sh-t3">Nothing better turned up.</p>}
            {listed === 0 && !ideas && <p className="sh-s sh-t3">{better ? "No extra tool is needed for this." : "Improve the prompt and matching tools appear here."}</p>}
          </fieldset>

          {!later && (
            <fieldset className="st-need">
              <legend className="sh-cap">Who works on it</legend>
              <div className="st-chips">
                {ROLES.map(([id, name, hint]) => (
                  <button key={id} type="button" className="st-chip" title={hint} aria-pressed={team.includes(id)} onClick={() => setTeam(team.includes(id) ? team.filter((r) => r !== id) : [...team, id])}>{name}</button>
                ))}
              </div>
            </fieldset>
          )}

          {!later && plan.studio.rules.trim() && (
            <fieldset className="st-need">
              <legend className="sh-cap">Your rules, included</legend>
              <p className="st-rulelist sh-s sh-t2">{plan.studio.rules.trim()}</p>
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

          <button type="button" className="sh-link sh-s" onClick={onStudio}>Change my defaults</button>
        </div>
      </div>

      <footer>
        {error && <p className="sh-s st-wrap" role="alert">{error}</p>}
        <p className="st-info sh-s" role="status">
          {later
            ? added.length
              ? `${extra ? `Adds about ${extra.toLocaleString("en-US")} tokens` : "Adds a new tool"}. The chat restarts to load it and rereads ${context ? `about ${short(context)} tokens` : "its history"}.`
              : "Nothing extra is added to this chat."
            : `Your setup adds about ${extra.toLocaleString("en-US")} tokens to this chat.`}
          {unmeasured > 0 && ` ${unmeasured} of the tools ${unmeasured === 1 ? "has" : "have"} no measured cost, so it will be more.`}
        </p>
        <div className="st-actions">
          <button type="button" className="sh-btn sh-ghost" disabled={!!busy} onClick={check}>{busy === "exists" ? "Checking…" : "Does this already exist?"}</button>
          <button type="button" className="sh-btn sh-ghost" disabled={!!busy} onClick={research}>{busy === "research" ? "Searching…" : "Find newer tools"}</button>
          <span className="sh-grow" />
          <button type="button" className="sh-btn sh-ghost" onClick={onCancel}>Cancel</button>
          <button type="button" className="sh-btn" disabled={!!busy} onClick={() => finish({ tools: [], plain: true })} title={later ? "Sends your words and adds nothing." : "Sends only your words: no rules, team or tools."}>Send as typed</button>
          {better
            ? <button type="button" className="sh-btn sh-pri" disabled={!!busy || !text.trim()} onClick={useBetter}>{busy.startsWith("Fetching") ? busy : "Send better prompt"}</button>
            : <button type="button" className="sh-btn sh-pri" autoFocus disabled={!!busy} onClick={() => finish({})}>{later ? (added.length ? "Add and send" : "Send") : "Start with this setup"}</button>}
        </div>
      </footer>
    </dialog>
  );
}
