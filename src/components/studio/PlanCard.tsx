import { useEffect, useRef, useState, type ReactNode } from "react";
import { agentClis, getSettings, saveSettings, studioSave, packsChecks, packsView, studioExists, studioGet, studioImprove, studioResearch, studioView, type PacksView, type StudioBetter, type StudioIdea, type StudioPlan, type StudioTool, type StudioVerdict, type Provider } from "../../api";
import { tokens as short } from "../../format";
import { ART, NAME_DROPS, ROLES, RULE_IDEAS, SUB_AGENTS, costLabel, installsLabel, prettyName, runsCode, setupChoices, subAgentLine } from "../../features/studio";
import { providerName } from "../Agents";
import { RunPicker, type Run, type RunAgent } from "../RunPicker";
import { ToolCard } from "./ToolCard";
import { SpinIcon } from "../Icons";

const VERDICTS = { exists: "This already exists", partly: "Partly exists already", new: "Nothing like it found" };
const WRITER_KEY = "agentpulse.improveModel";
const EFFORT_KEY = "agentpulse.improveEffort";
const OFFERED = 16;
const TICKED = 4;
const TIDY_KEY = "agentpulse.tidyUp";
const PAGE = 24;
const AGENTS_KEY = "agentpulse.subAgents";

type Picked = { drops: string[]; rules: string[]; roles: string[]; agents: string; tidy: boolean };
type Draft = { better: StudioBetter; text: string; off: string[]; picked: Picked };

const nothingPicked = (): Picked => ({ drops: [], rules: [], roles: [], agents: localStorage.getItem(AGENTS_KEY) ?? "", tidy: localStorage.getItem(TIDY_KEY) === "on" });

function fromModel(setup: StudioBetter["setup"]): Picked {
  const mine = nothingPicked();
  return {
    drops: setup.techniques.filter((id) => NAME_DROPS.some(([known]) => known === id)),
    rules: setup.rules.filter((name) => RULE_IDEAS.some(([known]) => known === name)),
    roles: setup.roles.filter((id) => ROLES.some(([known]) => known === id)),
    agents: setup.sub_agents ? String(setup.sub_agents) : mine.agents,
    tidy: mine.tidy || setup.cleanup,
  };
}
const drafts = new Map<string, Draft>();

export type Choice = { tools: string[]; team: string[]; plain: boolean; text?: string; changed?: boolean; tidy?: boolean };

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

type RowProps = { name: string; category?: string; line?: string; meta: string; checked: boolean; disabled?: boolean; onChange: () => void };

function Row({ name, category = "", line, meta, checked, disabled, onChange }: RowProps) {
  const [from, to] = ART[category] ?? ["#26272b", "#55585f"];
  return (
    <div className="st-option" style={{ borderLeft: `3px solid ${to}`, backgroundImage: `linear-gradient(90deg, ${from}33, transparent 60%)` }}>
      <label>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
        <span>
          <b>{prettyName(name)}</b>
          {line && <span className="sh-s sh-t2 st-about" title={line}>{line}</span>}
          <span className="sh-s sh-t3">{meta}</span>
        </span>
      </label>
    </div>
  );
}

const about = (t: StudioTool) => [installsLabel(t.installs), t.always ? "on in Claude" : costLabel(t), ...(runsCode(t).length ? [`adds ${runsCode(t).join(" and ")}`] : []), ...(t.ready || t.always ? [] : ["will be fetched"])].join(" · ");

export function PlanCard({ runs, onThrifty, agent, session, context, project, prompt, loaded, plan, onStart, onCancel, onStudio }: Props) {
  const key = `${project}\n${prompt}`;
  const saved = drafts.get(key);
  const dialog = useRef<HTMLDialogElement>(null);
  const [team, setTeam] = useState(plan.studio.team);
  const [rules, setRules] = useState(plan.studio.rules);
  const [noComments, setNoComments] = useState<boolean | null>(null);
  const [picked, setPicked] = useState<Picked>(() => saved?.picked ?? nothingPicked());
  const { tidy, agents } = picked;
  const pick = (change: Partial<Picked>) => setPicked((now) => ({ ...now, ...change }));
  const without = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  useEffect(() => { getSettings().then((s) => setNoComments(s.packs.no_comments)).catch(() => {}); }, []);
  const toggleRule = (line: string) => {
    const lines = rules.split("\n").filter((l) => l.trim());
    const next = (lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line]).join("\n");
    studioSave({ ...plan.studio, rules: next }).then(() => { plan.studio.rules = next; setRules(next); }).catch((e) => setError(String(e)));
  };
  const toggleComments = () => getSettings()
    .then((s) => saveSettings({ ...s, packs: { ...s.packs, no_comments: !s.packs.no_comments } }))
    .then((s) => setNoComments(s.packs.no_comments))
    .catch((e) => setError(String(e)));
  const [added, setAdded] = useState<StudioTool[]>([]);
  const [catalog, setCatalog] = useState<StudioTool[] | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const drops = picked.drops;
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
  const picks = (better?.tools ?? []).filter((p) => p.tool && !defaults.some((t) => t.id === p.tool!.id));
  const inChat = (t: StudioTool) => !!loaded && (loaded.includes(t.name) || plan.studio.tools.includes(t.id));
  const picksOn = claude ? picks.filter((p) => !off.includes(p.name) && !p.tool!.always && !inChat(p.tool!)).map((p) => p.tool!) : [];
  const extras = added.filter((t) => !defaults.some((d) => d.id === t.id) && !picks.some((p) => p.tool!.id === t.id));
  const wanted = claude ? [...picksOn, ...extras.filter((t) => !t.always && !inChat(t))] : [];
  const listed = (t: StudioTool) => defaults.some((d) => d.id === t.id) || picks.some((p) => p.tool!.id === t.id);
  const popular = [...(catalog ?? [])].filter((t) => !t.name.endsWith("-lsp")).sort((a, b) => b.installs - a.installs);
  const offered = [...new Map([...plan.needs.flatMap((n) => n.options), ...popular].map((t) => [t.id, t])).values()].filter((t) => !listed(t) && !(claude && t.always)).slice(0, OFFERED);
  const rows = [...offered, ...extras.filter((t) => !offered.some((o) => o.id === t.id))];
  const messageRules = RULE_IDEAS.filter(([name, line]) => picked.rules.includes(name) && !rules.split("\n").includes(line));
  const messageRoles = ROLES.filter(([id]) => picked.roles.includes(id) && !team.includes(id));
  const notes = [
    ...(agent === "local" || !agents ? [] : [subAgentLine(agents)]),
    ...messageRules.map(([, line]) => line),
    ...messageRoles.map(([, name, hint]) => `Also act as the ${name.toLowerCase()}: ${hint}.`),
    ...(claude ? [] : extras.map((t) => `Work the way the ${prettyName(t.name)} add-on would: ${t.description}`)),
    ...NAME_DROPS.filter(([id]) => drops.includes(id)).map(([, , line]) => line),
  ];
  const teamChanged = later && team.join() !== plan.studio.team.join();
  const tools = [...new Set([...chosen, ...wanted].map((t) => t.id))];
  const missing = wanted.filter((t) => !t.ready);
  const [writerEffort, setWriterEffort] = useState(() => localStorage.getItem(EFFORT_KEY) ?? "");
  const [web, setWeb] = useState<Run>({ agent: "claude", model: "sonnet", effort: "" });
  const current = writers.includes(writer) ? writer : writers[0] ?? "claude";
  const writerModel = models[current] ?? "";
  const toggleAdded = (t: StudioTool) => setAdded(added.some((a) => a.id === t.id) ? added.filter((a) => a.id !== t.id) : [...added, t]);

  useEffect(() => { studioView().then((v) => setCatalog(v.tools)).catch(() => setCatalog([])); }, []);
  useEffect(() => { packsView(project).then((v) => setChecks(v.checks)).catch(() => {}); }, [project]);
  useEffect(() => {
    const page = dialog.current!;
    const behind = [...(page.parentElement?.children ?? [])].filter((c): c is HTMLElement => c !== page && !c.classList.contains("ide-title") && !(c as HTMLElement).inert);
    behind.forEach((c) => (c.inert = true));
    page.show();
    return () => behind.forEach((c) => (c.inert = false));
  }, []);
  useEffect(() => { agentClis().then((all) => setWriters(all.filter((c) => c.installed).map((c) => c.id))).catch(() => setWriters(["claude"])); }, []);
  useEffect(() => { if (better) drafts.set(key, { better, text, off, picked }); else drafts.delete(key); }, [key, better, text, off, picked]);

  const costly = [...chosen, ...wanted].filter((t) => !t.always);
  const extra = costly.reduce((sum, t) => sum + (t.tokens ?? 0), later ? 0 : plan.base_tokens);
  const unmeasured = costly.filter((t) => t.tokens == null).length;

  const check = () => {
    setBusy("exists");
    setError("");
    studioExists(prompt, web.model, web.effort).then(setVerdict).catch((e) => setError(String(e))).finally(() => setBusy(""));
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
    onStart({ tools, team, plain: false, changed: teamChanged, tidy: claude && tidy && !choice.plain, ...choice });
  };
  const words = () => [better ? text.trim() : prompt, ...notes].join("\n");

  const improve = () => {
    setBusy("improve");
    setError("");
    localStorage.setItem(WRITER_KEY, current);
    if (current === "claude") localStorage.setItem(`${WRITER_KEY}.claude`, writerModel);
    localStorage.setItem(EFFORT_KEY, writerEffort);
    studioImprove(project, prompt, current, writerModel, writerEffort, session, setupChoices()).then((b) => {
      setBetter(b);
      setPicked(fromModel(b.setup));
      setOff(b.tools.slice(TICKED).map((t) => t.name));
      setText([b.prompt, ...b.tools.slice(0, TICKED).filter((t) => t.tool).map((t) => `- ${t.line}`)].join("\n"));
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
  const browse = () => setBrowsing(true);
  const get = (id: string) => {
    setBusy(id);
    setError("");
    studioGet(id).then(loadCatalog).catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const research = () => {
    setBusy("research");
    setError("");
    studioResearch(prompt, web.model, web.effort).then(setIdeas).catch((e) => setError(String(e))).finally(() => setBusy(""));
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
            {notes.length > 0 && <div className="st-hint sh-s"><b>Also added when you send:</b><ul className="st-questions">{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
            <RunPicker label="Rewrites" value={{ agent: current as RunAgent, model: writerModel, effort: writerEffort }} agents={(writers.length ? writers : ["claude"]) as RunAgent[]}
              onChange={(run) => { setWriter(run.agent); setModels((m) => ({ ...m, [run.agent]: run.model })); setWriterEffort(run.effort); }} />
            {better ? (
              <>
                <span className="sh-cap">Better prompt · edit anything</span>
                <textarea className="st-better" aria-label="Better prompt" value={text} onChange={(e) => setText(e.target.value)} />
                <div className="st-ask">
                  <button type="button" className="sh-btn" disabled={!!busy} onClick={improve}>{busy === "improve" ? <><SpinIcon size={13} />Writing…</> : "Write it again"}</button>
                  {better.used_tokens > 0 && <span className="sh-s sh-t3">Used about {short(better.used_tokens)} tokens</span>}
                </div>
                {better.questions.length > 0 && <div className="st-hint sh-s"><b>Add to the prompt if you know:</b><ul className="st-questions">{better.questions.map((q) => <li key={q}>{q}</li>)}</ul></div>}
                {better.words.length > 0 && <dl className="st-words sh-s">{better.words.map((w) => <div key={w.term}><dt>{w.term}</dt><dd className="sh-t3">{w.meaning}</dd></div>)}</dl>}
              </>
            ) : (
              <>
                <button type="button" className="sh-btn sh-pri st-improve" disabled={!!busy || writers.length === 0} onClick={improve}>{busy === "improve" ? <><SpinIcon size={14} />Writing a better prompt…</> : claude ? "✦ Improve it and pick the tools" : "✦ Improve my prompt"}</button>
                <span className="sh-s sh-t3">{agent === "local" ? `This one call sends your request to ${providerName(current as Provider)}. Send as typed keeps it on this computer.` : "One small call on your own account. You see the result before anything is sent."}</span>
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
            <h3><i>2</i>Tools and techniques</h3>
            <span className="sh-cap">Say it by name · works with every agent</span>
            <div className="st-chips">{NAME_DROPS.map(([id, name, line]) => <button key={id} type="button" className="st-chip" title={line} aria-pressed={drops.includes(id)} onClick={() => pick({ drops: without(drops, id) })}>{name}</button>)}</div>
            {drops.includes("higgsfield") && <button type="button" className="sh-link sh-s" title={`${plan.higgsfield.about}\n${plan.higgsfield.command}`} onClick={() => navigator.clipboard.writeText(plan.higgsfield.command).catch(() => setError(plan.higgsfield.command))}>Want real Higgsfield images? Copy the paid setup command</button>}
            <span className="sh-cap">{claude ? "Add-ons loaded into the chat" : `Add-ons · ${providerName(agent as Provider)} can't load them, so ticking one adds it to your message by name`}</span>
            <div className="st-tools">
              {defaults.map((t) => <Row key={t.id} name={t.name} category={t.category} line={t.description} meta={`Your default · ${about(t)}`} disabled={t.always} checked={t.always || !dropped.includes(t.id)} onChange={() => setDropped(dropped.includes(t.id) ? dropped.filter((d) => d !== t.id) : [...dropped, t.id])} />)}
              {picks.map(({ name, line, tool }) => <Row key={name} name={name} category={tool!.category} line={line} meta={claude && inChat(tool!) ? `${installsLabel(tool!.installs)} · already in this chat` : `Recommended for this · ${claude ? about(tool!) : installsLabel(tool!.installs)}`} checked={!off.includes(name)} onChange={() => toggle(name, line)} />)}
              {rows.map((t) => <Row key={t.id} name={t.name} category={t.category} line={t.description} meta={claude ? about(t) : installsLabel(t.installs)} checked={added.some((a) => a.id === t.id) || (claude && inChat(t))} disabled={claude && inChat(t)} onChange={() => toggleAdded(t)} />)}
            </div>
            {catalog?.length === 0 && <p className="sh-s sh-t3">No add-on catalog yet. Open Plugins in a Claude chat once so Claude Code downloads it.</p>}
            {!better && <p className="st-hint sh-s sh-t2">Press <b>Improve</b> and the model reads your request and project, then recommends tools here with a reason for each.</p>}
            {ideas?.map((i) => (
              <div key={i.url} className="st-option">
                <span><b>{i.name}</b><span className="sh-s sh-t2 st-wrap">{i.why}</span><span className="sh-s sh-t3 st-wrap">{i.url}</span></span>
                {i.id ? <button type="button" className="sh-btn" aria-pressed={added.some((a) => a.id === i.id)} onClick={() => { const t = catalog?.find((x) => x.id === i.id); if (t) toggleAdded(t); }}>{added.some((a) => a.id === i.id) ? "✓ Added" : "Add"}</button>
                  : <button type="button" className="sh-btn" onClick={() => navigator.clipboard.writeText(i.url).catch(() => setError(i.url))}>Copy link</button>}
              </div>
            ))}
            {ideas?.length === 0 && <p className="sh-s sh-t3">Nothing better turned up.</p>}
            <RunPicker label="Web checks" value={web} agents={["claude"]} onChange={setWeb} up />
            <div className="st-ask">
              <button type="button" className="sh-btn" onClick={browse}>Browse all tools</button>
              <button type="button" className="sh-btn" disabled={!!busy || !claudeHere} onClick={research}>{busy === "research" ? "Searching…" : "Check the web for newer"}</button>
            </div>
          </section>

          <section className="st-col" aria-label="Who does the work">
            <h3><i>3</i>Who does the work</h3>
            <div className="st-runs">{runs}</div>
            {claude && onThrifty && plan.size === "small" && (
              <div className="st-hint sh-s"><b>This looks small.</b> Sonnet costs less per token and is usually enough. <button type="button" className="sh-link" onClick={onThrifty}>Use it</button></div>
            )}
            {better && <p className="st-hint sh-s sh-t2">✦ marks what the model picked for this message only. Your defaults stay as they are.</p>}
            {agent !== "local" && <>
              <span className="sh-cap">Sub-agents · your choice is remembered</span>
              <div className="st-chips" role="group" aria-label="Sub-agents">{SUB_AGENTS.map((n) => <button key={n || "off"} type="button" className="st-chip" aria-pressed={agents === n} onClick={() => { localStorage.setItem(AGENTS_KEY, n); pick({ agents: n }); }}>{n === "" ? "Off" : n === "auto" ? "Agent decides" : n}</button>)}</div>
              {!!agents && <p className="sh-s sh-t3">{subAgentLine(agents)} Each one uses its own tokens.</p>}
            </>}
            <span className="sh-cap">Team</span>
            <div className="st-chips">{ROLES.map(([id, name, hint]) => { const mine = messageRoles.some(([known]) => known === id); return <button key={id} type="button" className="st-chip" title={hint} aria-pressed={team.includes(id) || mine} onClick={() => (mine ? pick({ roles: without(picked.roles, id) }) : setTeam(without(team, id)))}>{mine ? "✦ " : ""}{name}</button>; })}</div>
            <ul className="st-questions sh-s sh-t3">{ROLES.filter(([id]) => team.includes(id)).map(([id, name, hint]) => <li key={id}>{name}: {hint}</li>)}</ul>
            <span className="sh-cap">Rules · tick once, every new chat remembers</span>
            <div className="st-chips">
              {noComments !== null && <button type="button" className="st-chip" title="Jharoka also checks the changes for added comments" aria-pressed={noComments} onClick={toggleComments}>No code comments</button>}
              {RULE_IDEAS.map(([name, line]) => { const mine = messageRules.some(([known]) => known === name); return <button key={name} type="button" className="st-chip" title={line} aria-pressed={rules.split("\n").includes(line) || mine} onClick={() => (mine ? pick({ rules: without(picked.rules, name) }) : toggleRule(line))}>{mine ? "✦ " : ""}{name}</button>; })}
            </div>
            {later && <p className="sh-s sh-t3">A rule ticked now applies to chats you start from now on.</p>}
            {claude && <label className="st-check"><input type="checkbox" checked={tidy} onChange={(e) => { pick({ tidy: e.target.checked }); localStorage.setItem(TIDY_KEY, e.target.checked ? "on" : "off"); }} /><span className="sh-s">When it finishes, clean up the code with /simplify (costs extra tokens)</span></label>}
            {checks.length > 0 && (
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
          {teamChanged && !costly.length
            ? `The chat restarts to apply your team and rereads ${context ? `about ${short(context)} tokens` : "its history"}.`
            : later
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
            <button type="button" className="sh-btn sh-pri" disabled={!!busy || (!!better && !text.trim())} onClick={() => finish(better || notes.length ? { text: words() } : {})}>{busy.startsWith("Fetching") ? busy : better ? "Send better prompt" : later && !costly.length ? "Send" : "Send with this setup"}</button>
          </>
        )}
      </footer>
    </dialog>
  );
}
