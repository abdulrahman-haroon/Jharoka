import { useEffect, useRef, useState, type ReactNode } from "react";
import { agentClis, packsChecks, packsView, studioExists, studioGet, studioImprove, studioResearch, studioView, type PacksView, type StudioBetter, type StudioIdea, type StudioPlan, type StudioTool, type StudioVerdict, type Provider } from "../../api";
import { tokens as short } from "../../format";
import { ROLES, costLabel, installsLabel, prettyName, runsCode } from "../../features/studio";
import { providerName } from "../Agents";
import { CopilotModelSelect } from "../cockpit/CopilotModelSelect";
import { ModelSelect } from "../cockpit/ModelSelect";
import { SearchSelect } from "../SearchSelect";
import { ToolCard } from "./ToolCard";

const VERDICTS = { exists: "This already exists", partly: "Partly exists already", new: "Nothing like it found" };
const WRITER_KEY = "agentpulse.improveModel";
const NAME_DROP = "Visual quality: aim for a Higgsfield-style result (cinematic, polished, high-end imagery and motion). This is only a style reference: do not call, install or sign up to Higgsfield.";
const PAGE = 24;

type Draft = { better: StudioBetter; text: string; off: string[] };
const drafts = new Map<string, Draft>();

export type Choice = { tools: string[]; team: string[]; plain: boolean; text?: string };

type Props = {
  runs: ReactNode;
  onThrifty?: () => void;
  agent: string;
  session: string | null;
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

export function PlanCard({ runs, onThrifty, agent, session, context, project, prompt, loaded, plan, onStart, onCancel, onStudio }: Props) {
  const key = `${project}\n${prompt}`;
  const saved = drafts.get(key);
  const dialog = useRef<HTMLDialogElement>(null);
  const [team, setTeam] = useState(plan.studio.team);
  const [added, setAdded] = useState<StudioTool[]>([]);
  const [catalog, setCatalog] = useState<StudioTool[] | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [dropName, setDropName] = useState(false);
  const [writers, setWriters] = useState<string[]>([]);
  const [dropped, setDropped] = useState<string[]>([]);
  const [checks, setChecks] = useState<PacksView["checks"]>([]);
  const [ideas, setIdeas] = useState<StudioIdea[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [verdict, setVerdict] = useState<StudioVerdict | null>(null);
  const [writer, setWriter] = useState(() => localStorage.getItem(WRITER_KEY) ?? "claude");
  const [models, setModels] = useState<Record<string, string>>(() => ({ claude: localStorage.getItem(`${WRITER_KEY}.claude`) ?? "sonnet", codex: "", copilot: "auto" }));
  const [better, setBetter] = useState<StudioBetter | null>(saved?.better ?? null);
  const [text, setText] = useState(saved?.text ?? "");
  const [off, setOff] = useState<string[]>(saved?.off ?? []);
  const later = loaded !== null;
  const claude = agent === "claude";
  const defaults = later || !claude ? [] : plan.chosen;
  const chosen = defaults.filter((t) => !dropped.includes(t.id));
  const picks = (better?.tools ?? []).filter((p) => claude && p.tool && !defaults.some((t) => t.id === p.tool!.id));
  const inChat = (t: StudioTool) => !!loaded && (loaded.includes(t.name) || plan.studio.tools.includes(t.id));
  const picksOn = picks.filter((p) => !off.includes(p.name) && !p.tool!.always && !inChat(p.tool!)).map((p) => p.tool!);
  const extras = claude ? added.filter((t) => !defaults.some((d) => d.id === t.id) && !picks.some((p) => p.tool!.id === t.id)) : [];
  const wanted = [...picksOn, ...extras.filter((t) => !t.always && !inChat(t))];
  const tools = [...new Set([...chosen, ...wanted].map((t) => t.id))];
  const missing = wanted.filter((t) => !t.ready);
  const current = writers.includes(writer) ? writer : writers[0] ?? "claude";
  const writerModel = models[current] ?? "";
  const toggleAdded = (t: StudioTool) => setAdded(added.some((a) => a.id === t.id) ? added.filter((a) => a.id !== t.id) : [...added, t]);

  useEffect(() => { packsView(project).then((v) => setChecks(v.checks)).catch(() => {}); }, [project]);
  useEffect(() => {
    const page = dialog.current!;
    const behind = [...(page.parentElement?.children ?? [])].filter((c): c is HTMLElement => c !== page && !c.classList.contains("ide-title") && !(c as HTMLElement).inert);
    behind.forEach((c) => (c.inert = true));
    page.show();
    return () => behind.forEach((c) => (c.inert = false));
  }, []);
  useEffect(() => { agentClis().then((all) => setWriters(all.filter((c) => c.installed).map((c) => c.id))).catch(() => setWriters(["claude"])); }, []);
  useEffect(() => { if (better) drafts.set(key, { better, text, off }); else drafts.delete(key); }, [key, better, text, off]);

  const costly = [...chosen, ...wanted].filter((t) => !t.always);
  const extra = costly.reduce((sum, t) => sum + (t.tokens ?? 0), later ? 0 : plan.base_tokens);
  const unmeasured = costly.filter((t) => t.tokens == null).length;

  const check = () => {
    setBusy("exists");
    setError("");
    studioExists(prompt).then(setVerdict).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const finish = async (choice: Partial<Choice>) => {
    setError("");
    try {
      for (const t of choice.plain ? [] : missing) {
        setBusy(`Fetching ${prettyName(t.name)}…`);
        await studioGet(t.id);
      }
    } catch (e) {
      setError(String(e));
      setBusy("");
      return;
    }
    drafts.delete(key);
    onStart({ tools, team, plain: false, ...choice });
  };
  const words = () => [better ? text.trim() : prompt, ...(dropName ? [NAME_DROP] : [])].join("\n");

  const improve = () => {
    setBusy("improve");
    setError("");
    localStorage.setItem(WRITER_KEY, current);
    if (current === "claude") localStorage.setItem(`${WRITER_KEY}.claude`, writerModel);
    studioImprove(project, prompt, current, writerModel, session).then((b) => {
      setBetter(b);
      setOff([]);
      setText([b.prompt, ...(claude ? b.tools.filter((t) => t.tool).map((t) => `- ${t.line}`) : [])].join("\n"));
    }).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const toggle = (name: string, line: string) => {
    const on = off.includes(name);
    setOff(on ? off.filter((n) => n !== name) : [...off, name]);
    setText(on ? `${text}\n- ${line}` : text.replace(`\n- ${line}`, ""));
  };
  const approve = (id: string, on: boolean) => {
    const ids = checks.filter((c) => (c.id === id ? on : c.approved)).map((c) => c.id);
    packsChecks(project, ids).then(() => packsView(project)).then((v) => setChecks(v.checks)).catch((e) => setError(String(e)));
  };
  const loadCatalog = () => studioView().then((v) => setCatalog(v.tools)).catch((e) => setError(String(e)));
  const browse = () => {
    setBrowsing(true);
    if (!catalog) loadCatalog();
  };
  const get = (id: string) => {
    setBusy(id);
    setError("");
    studioGet(id).then(loadCatalog).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const research = () => {
    setBusy("research");
    setError("");
    studioResearch(prompt).then(setIdeas).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };

  const found = (catalog ?? [])
    .filter((t) => (!category || t.category === category) && (!search.trim() || `${t.name} ${t.description}`.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => b.installs - a.installs);
  const categories = [...new Set((catalog ?? []).map((t) => t.category).filter(Boolean))].filter((c) => catalog!.filter((t) => t.category === c).length >= 5).sort();
  const claudeHere = writers.includes("claude");

  return (
    <dialog ref={dialog} className="st-plan" aria-labelledby="st-plan-title" onKeyDown={(e) => { if (e.key === "Escape" && !document.querySelector(".mp-pop")) { if (browsing) setBrowsing(false); else onCancel(); } }}>
      <header>
        <button type="button" className="sh-btn" autoFocus onClick={browsing ? () => setBrowsing(false) : onCancel}>← Back</button>
        <div>
          <h2 id="st-plan-title">{browsing ? "All tools" : later ? "Before I send this" : "Set up this task"}</h2>
          <p className="sh-s sh-t3 st-quote">{project} · {later ? "open chat" : "new chat"} · “{prompt}”</p>
        </div>
      </header>

      {browsing ? (
        <div className="st-browse">
          <div className="st-filter">
            <input type="search" className="sh-input" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder={catalog ? `Search ${catalog.length} tools, e.g. video, database, design` : "Loading the catalog…"} aria-label="Search tools" />
          </div>
          <div className="st-chips" role="group" aria-label="Category">
            {["", ...categories].map((c) => <button key={c || "all"} type="button" className="st-chip" aria-pressed={category === c} onClick={() => { setCategory(c); setShown(PAGE); }}>{c || "all"}</button>)}
          </div>
          {catalog?.length === 0 && <p className="sh-t3">No catalog found. Open Plugins in a Claude chat once so Claude Code downloads it.</p>}
          <div className="st-grid">
            {found.slice(0, shown).map((t) => <ToolCard key={t.id} tool={t} on={tools.includes(t.id) || added.some((a) => a.id === t.id)} busy={!!busy} onGet={() => get(t.id)} onToggle={() => (defaults.some((d) => d.id === t.id) ? setDropped(dropped.includes(t.id) ? dropped.filter((d) => d !== t.id) : [...dropped, t.id]) : toggleAdded(t))} />)}
          </div>
          {found.length > shown && <button type="button" className="sh-btn" onClick={() => setShown(shown + PAGE)}>Show more</button>}
        </div>
      ) : (
        <div className="st-body">
          <section className="st-col" aria-label="Your request">
            <h3><i>1</i>Your request</h3>
            <p className="st-asked">{prompt}</p>
            {dropName && <p className="st-hint sh-s"><b>Also added when you send:</b> {NAME_DROP}</p>}
            <span className="sh-cap">Who rewrites it</span>
            <div className="st-ask">
              <SearchSelect className="sh-input" label="Who rewrites it" value={current} onChange={setWriter} options={(writers.length ? writers : ["claude"]).map((id) => ({ value: id, label: providerName(id as Provider) }))} />
              {current === "claude"
                ? <ModelSelect model="" picked={writerModel} up={false} label="Model that rewrites" onPick={(m) => setModels({ ...models, claude: m })} />
                : <CopilotModelSelect agent={current as "codex" | "copilot"} value={writerModel} seen={[]} up={false} onPick={(m) => setModels({ ...models, [current]: m })} />}
            </div>
            {better ? (
              <>
                <span className="sh-cap">Better prompt · edit anything</span>
                <textarea className="st-better" aria-label="Better prompt" value={text} onChange={(e) => setText(e.target.value)} />
                <div className="st-ask">
                  <button type="button" className="sh-btn" disabled={!!busy} onClick={improve}>{busy === "improve" ? "Writing…" : "Write it again"}</button>
                  {better.used_tokens > 0 && <span className="sh-s sh-t3">Used about {short(better.used_tokens)} tokens</span>}
                </div>
                {better.questions.length > 0 && <div className="st-hint sh-s"><b>Add to the prompt if you know:</b><ul className="st-questions">{better.questions.map((q) => <li key={q}>{q}</li>)}</ul></div>}
                {better.words.length > 0 && <dl className="st-words sh-s">{better.words.map((w) => <div key={w.term}><dt>{w.term}</dt><dd className="sh-t3">{w.meaning}</dd></div>)}</dl>}
              </>
            ) : (
              <>
                <button type="button" className="sh-btn sh-pri st-improve" disabled={!!busy || writers.length === 0} onClick={improve}>{busy === "improve" ? "Writing a better prompt…" : claude ? "✦ Improve it and pick the tools" : "✦ Improve my prompt"}</button>
                <span className="sh-s sh-t3">One small call on your own account. You see the result before anything is sent.</span>
              </>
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
          </section>

          <section className="st-col" aria-label="Tools">
            <h3><i>2</i>Tools</h3>
            {claude ? (
              <>
                {defaults.map((t) => <Row key={t.id} name={t.name} line={t.description} meta={`Your default · ${about(t)}`} disabled={t.always} checked={t.always || !dropped.includes(t.id)} onChange={() => setDropped(dropped.includes(t.id) ? dropped.filter((d) => d !== t.id) : [...dropped, t.id])} />)}
                {picks.map(({ name, line, tool }) => <Row key={name} name={name} line={line} meta={inChat(tool!) ? `${installsLabel(tool!.installs)} · already in this chat` : `Recommended for this · ${about(tool!)}`} checked={!off.includes(name)} onChange={() => toggle(name, line)} />)}
                {extras.map((t) => <Row key={t.id} name={t.name} line={t.description} meta={`You added it · ${about(t)}`} checked onChange={() => toggleAdded(t)} />)}
                {!better && <p className="st-hint sh-s sh-t2">Press <b>Improve it</b> and the model reads your request and project, then recommends tools here with a reason for each.</p>}
                {better && picks.length === 0 && <p className="sh-s sh-t3">No extra tool is recommended for this.</p>}
                {ideas?.map((i) => (
              <div key={i.url} className="st-option">
                <span><b>{i.name}</b><span className="sh-s sh-t2 st-wrap">{i.why}</span><span className="sh-s sh-t3 st-wrap">{i.url}</span></span>
                    {i.id ? <button type="button" className="sh-btn" aria-pressed={added.some((a) => a.id === i.id)} onClick={() => studioView().then((v) => { const t = v.tools.find((x) => x.id === i.id); if (t) toggleAdded(t); })}>{added.some((a) => a.id === i.id) ? "✓ Added" : "Add"}</button>
                  : <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError(i.url))}>Copy link</button>}
              </div>
            ))}
                {ideas?.length === 0 && <p className="sh-s sh-t3">Nothing better turned up.</p>}
                <div className="st-ask">
                  <button type="button" className="sh-btn" onClick={browse}>Browse all tools</button>
                  <button type="button" className="sh-btn" disabled={!!busy || !claudeHere} onClick={research}>{busy === "research" ? "Searching…" : "Check the web for newer"}</button>
                </div>
              </>
            ) : <p className="st-hint sh-s sh-t2">Add-on tools work with Claude Code only for now. The better prompt still works for {providerName(agent as Provider)}.</p>}

            <span className="sh-cap">Name-drop, no account needed</span>
            <Row name={plan.higgsfield.name} line="Adds the name to your prompt as a style reference for visuals." meta="Free. Nothing is connected, so Higgsfield itself makes no images." checked={dropName} onChange={() => setDropName(!dropName)}>
              <button type="button" className="sh-btn" title={`${plan.higgsfield.about}\n${plan.higgsfield.command}`} onClick={() => navigator.clipboard.writeText(plan.higgsfield.command).catch(() => setError(plan.higgsfield.command))}>Copy paid setup</button>
            </Row>
          </section>

          <section className="st-col" aria-label="Who does the work">
            <h3><i>3</i>Who does the work</h3>
            <div className="st-runs">{runs}</div>
            {claude && onThrifty && plan.size === "small" && (
              <div className="st-hint sh-s"><b>This looks small.</b> Sonnet at low effort costs less and is usually enough. <button type="button" className="sh-link" onClick={onThrifty}>Use it</button></div>
            )}
            {!later && (
              <>
                <span className="sh-cap">Team</span>
                <div className="st-chips">{ROLES.map(([id, name, hint]) => <button key={id} type="button" className="st-chip" title={hint} aria-pressed={team.includes(id)} onClick={() => setTeam(team.includes(id) ? team.filter((r) => r !== id) : [...team, id])}>{name}</button>)}</div>
              </>
            )}
            {!later && plan.studio.rules.trim() && (
              <>
                <span className="sh-cap">Your rules, included</span>
                <p className="st-rulelist sh-s sh-t2">{plan.studio.rules.trim()}</p>
              </>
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
          </section>
        </div>
      )}

      <footer>
        {error && <p className="sh-s st-wrap st-error" role="alert">{error}</p>}
        <p className="st-info sh-s" role="status">
          {later
            ? costly.length
              ? `${extra ? `Adds about ${extra.toLocaleString("en-US")} tokens` : "Adds a new tool"}. The chat restarts to load it and rereads ${context ? `about ${short(context)} tokens` : "its history"}.`
              : "Nothing extra is added to this chat."
            : claude ? `Your setup adds about ${extra.toLocaleString("en-US")} tokens to this chat.` : "Your rules are sent along with this chat."}
          {unmeasured > 0 && ` ${unmeasured} of the tools ${unmeasured === 1 ? "has" : "have"} no measured cost, so it will be more.`}
        </p>
        <span className="sh-grow" />
        {browsing ? <button type="button" className="sh-btn sh-pri" onClick={() => setBrowsing(false)}>Done</button> : (
          <>
            {claudeHere && <button type="button" className="sh-btn sh-ghost" disabled={!!busy} onClick={check}>{busy === "exists" ? "Checking…" : "Does this already exist?"}</button>}
            <button type="button" className="sh-btn sh-ghost" disabled={!!busy} onClick={onCancel}>Cancel</button>
            <button type="button" className="sh-btn" disabled={!!busy} onClick={() => finish({ tools: [], plain: true })} title={later ? "Sends your words and adds nothing." : "Sends only your words: no rules, team or tools."}>Send as typed</button>
            <button type="button" className="sh-btn sh-pri" disabled={!!busy || (!!better && !text.trim())} onClick={() => finish(better || dropName ? { text: words() } : {})}>{busy.startsWith("Fetching") ? busy : better ? "Send better prompt" : later && !costly.length ? "Send" : "Send with this setup"}</button>
          </>
        )}
      </footer>
    </dialog>
  );
}
