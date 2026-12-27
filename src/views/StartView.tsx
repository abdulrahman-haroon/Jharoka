import { useEffect, useState } from "react";
import { startProject, startPrompt, type StartAgent, type StartAnswers } from "../api";
import { BoxIcon, CheckIcon, GlobeIcon, GraphIcon, MonitorIcon, PhoneIcon, TerminalIcon } from "../components/Icons";
import { AgentIcon } from "../components/Agents";
import { AgentModel } from "../components/AgentModel";
import { useClaudeModelName } from "../components/cockpit/ModelSelect";
import { effortName } from "../features/models";
import { useStored } from "../features/useStored";
import { InfoTip } from "../components/InfoTip";

const PLATFORMS = [
  ["web", "Web app", "Runs in a browser", <GlobeIcon size={20} />],
  ["desktop", "Desktop", "Installed on a computer", <MonitorIcon size={20} />],
  ["mobile", "Mobile", "Phones and tablets", <PhoneIcon size={20} />],
  ["api", "API", "Used by other programs", <GraphIcon size={20} />],
  ["cli", "CLI tool", "Run from a terminal", <TerminalIcon size={20} />],
  ["library", "Library", "A package others import", <BoxIcon size={20} />],
] as const;
const EXAMPLES = [
  "A shared shopping list my family can update from their phones.",
  "A tool that renames and sorts my photos by the date they were taken.",
  "An API that sends a reminder before an invoice is due.",
];
const EXTRAS = [
  ["ci", "CI/CD"], ["tests", "Tests"], ["release", "Release pipeline"], ["security", "Security policy"], ["notes", "Project notes"],
] as const;
const AGENTS: [StartAgent, string, string][] = [
  ["claude", "Claude Code", "Anthropic"],
  ["codex", "Codex", "OpenAI"],
  ["copilot", "Copilot CLI", "GitHub"],
];
const STEPS = [
  ["Interview", "Restates what you told us and asks only what is missing. You confirm it."],
  ["Research", "Checks current versions and official docs. Every choice cites a source and a date."],
  ["Propose", "Offers 2 or 3 designs with honest trade-offs. You pick one, or ask for changes."],
  ["Scaffold", "Creates the repo, tests, lint and CI with pinned versions."],
  ["Record", "Writes why each choice was made into a blueprint every agent keeps current."],
];

function toggle(list: string[], item: string) {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

function Pill({ type, name, checked, onChange, children }: { type: "checkbox" | "radio"; name: string; checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label className="pill">
      <input type={type} name={name} className="sr-only" checked={checked} onChange={onChange} />
      <span>{checked && <CheckIcon size={13} />}{children}</span>
    </label>
  );
}

export function StartView() {
  const [idea, setIdea] = useState("");
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [experience, setExperience] = useState("");
  const [constraints, setConstraints] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [extras, setExtras] = useState<string[]>(["ci", "tests", "notes"]);
  const [folder, setFolder] = useState("");
  const [agent, setAgent] = useState<StartAgent>("claude");
  const [claudeModel, setClaudeModel] = useState("");
  const [copilotModel, setCopilotModel] = useStored("agentpulse.copilotModel", "fusion");
  const [effort, setEffort] = useState("");
  const claudeName = useClaudeModelName();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const answers: StartAnswers = { idea, platforms, experience, extras, constraints };
  const checks = [
    ["Idea", idea.trim().length >= 10],
    ["Platform", platforms.length > 0],
    ["Folder", folder.trim().length > 0],
  ] as const;
  const ready = checks.every((c) => c[1]);
  const label = AGENTS.find((a) => a[0] === agent)![1];
  const model = agent === "claude" ? claudeModel : agent === "copilot" ? copilotModel : "";
  const picked = [
    agent === "codex" ? "Model from Codex settings" : model ? (agent === "claude" ? claudeName(model) : model) : "Default model",
    agent !== "codex" && effort ? `${effortName(effort)} effort` : "",
  ].filter(Boolean).join(" · ");

  const run = async (work: () => Promise<string>, done: (r: string) => string) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ ok: true, text: done(await work()) });
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const showPreview = async () => {
    setMessage(null);
    try {
      setPreview(await startPrompt(answers));
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };

  // Open preview follows what is typed, so it never shows an older prompt.
  useEffect(() => { if (reviewing) void showPreview(); else setPreview(null); }, [reviewing, idea, platforms, experience, extras, constraints]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = () =>
    run(
      async () => {
        const text = await startPrompt(answers);
        await navigator.clipboard.writeText(text);
        return text;
      },
      () => "Prompt copied. Paste it into any agent, opened in an empty folder.",
    );

  return (
    <form className="start" onSubmit={(e) => e.preventDefault()}>
      <div className="start-main">
        <section className="card start-step">
          <header><span className="step-no">1</span><h2>What are you building?</h2><InfoTip label="Why Jharoka asks this">Your agent starts from this. The clearer the user and the goal, the fewer questions it asks and the better its designs fit.</InfoTip></header>
          <textarea rows={3} maxLength={1000} value={idea} onChange={(e) => setIdea(e.target.value)} aria-label="Your idea" placeholder="One or two sentences: who uses it, and what they do with it." />
          {idea.trim() ? <span className="field-hint">{idea.trim().length < 10 ? "A sentence or two is enough." : `${idea.length} / 1000`}</span> : (
            <div className="start-examples" role="group" aria-label="Example ideas">
              <span className="field-hint">Try one:</span>
              {EXAMPLES.map((e) => <button key={e} type="button" className="start-example" onClick={() => setIdea(e)}>{e}</button>)}
            </div>
          )}
        </section>

        <section className="card start-step">
          <header><span className="step-no">2</span><h2>Where will it run?</h2><InfoTip label="Why Jharoka asks this">The platform decides which tools and designs the agent researches. Pick more than one if it spans several.</InfoTip></header>
          <div className="start-tiles" role="group" aria-label="Platform">
            {PLATFORMS.map(([id, name, hint, icon]) => (
              <label key={id} className={`start-tile ${platforms.includes(id) ? "start-tile-on" : ""}`}>
                <input type="checkbox" className="sr-only" checked={platforms.includes(id)} onChange={() => setPlatforms(toggle(platforms, id))} />
                {icon}
                <b>{name}</b>
                <span>{hint}</span>
                {platforms.includes(id) && <i><CheckIcon size={13} /></i>}
              </label>
            ))}
          </div>
          <label className="field-label" htmlFor="experience">What do you already know? <span className="muted">Optional, helps tailor suggestions</span></label>
          <textarea id="experience" rows={2} maxLength={500} value={experience} onChange={(e) => setExperience(e.target.value)} placeholder="For example: strong backend, new to mobile." />
          <label className="field-label" htmlFor="constraints">Any limits or must-haves? <span className="muted">Optional, saves the agent asking</span></label>
          <textarea id="constraints" rows={2} maxLength={500} value={constraints} onChange={(e) => setConstraints(e.target.value)} placeholder="For example: free hosting only, TypeScript, must work offline, about 50 users." />
        </section>

        <section className="card start-step">
          <header><span className="step-no">3</span><h2>What should be set up?</h2><InfoTip label="What these options do">Each one is created for you in step 4 of the plan, with pinned versions. Project notes keep a record of why each choice was made.</InfoTip></header>
          <div className="pills" role="group" aria-label="Extras">
            {EXTRAS.map(([id, name]) => (
              <Pill key={id} type="checkbox" name="extra" checked={extras.includes(id)} onChange={() => setExtras(toggle(extras, id))}>{name}</Pill>
            ))}
          </div>
        </section>

        <section className="card start-step">
          <header><span className="step-no">4</span><h2>Where, and who builds it?</h2><InfoTip label="About the folder and the agent">The agent works only inside this new folder, on your own subscription. Jharoka itself makes no AI calls.</InfoTip></header>
          <label className="field-label" htmlFor="folder">New folder</label>
          <input id="folder" className="text" type="text" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="C:\path\to\new-project" spellCheck={false} />
          <span className="field-hint">It must not exist yet, or be empty.</span>
          <div className="agent-cards" role="radiogroup" aria-label="Agent">
            {AGENTS.map(([id, name, maker]) => (
              <label key={id} className={`agent-card ${agent === id ? "agent-card-on" : ""}`}>
                <input type="radio" name="agent" className="sr-only" checked={agent === id} onChange={() => { setAgent(id); setEffort(""); }} />
                <span className="agent-card-name agent-label"><AgentIcon provider={id} size={18} />{name}</span>
                <span className="muted">{maker}</span>
              </label>
            ))}
          </div>
          <div className="start-model">
            <span className="field-label">Model and effort</span>
            {agent === "codex" ? <span className="field-hint">Codex uses the model and reasoning level set in its own settings.</span>
              : <AgentModel agent={agent} claude={claudeModel} onClaude={setClaudeModel} copilot={copilotModel} onCopilot={setCopilotModel} codex="" onCodex={() => {}} effort={effort} onEffort={setEffort} up />}
          </div>
        </section>

        <section className="card start-review">
        <details className="start-preview" onToggle={(e) => setReviewing(e.currentTarget.open)}>
          <summary>Preview the prompt <span className="muted">what your agent receives</span></summary>
          {preview === null ? <p className="field-hint">{checks[0][1] && checks[1][1] ? "Writing it…" : "Add your idea and a platform to see it."}</p> : (
            <>
              <p className="field-hint">Your answers, tagged as data, then the 5-step playbook. About {Math.round(preview.length / 4).toLocaleString()} tokens. The agent can refine it with you before building.</p>
              <textarea className="start-preview-text" readOnly rows={12} value={preview} aria-label="Prompt your agent receives" />
            </>
          )}
        </details>
        </section>
      </div>

      <aside className="start-side">
        <section className="card">
          <h2 className="card-title">What happens next</h2>
          <ol className="timeline">
            {STEPS.map(([title, text], i) => (
              <li key={title}><span className="tl-dot">{i + 1}</span><div><strong>{title}</strong><p className="muted">{text}</p></div></li>
            ))}
          </ol>
          <p className="start-gates"><CheckIcon size={13} /> You stay in control: the agent waits for your OK after the interview and again after it proposes designs. Nothing is built before you choose.</p>
          <p className="field-hint">Jharoka makes no AI calls itself. Your agent does the work, on your own subscription, and asks before running anything.</p>
        </section>

        <section className="card start-go">
          <ul className="readiness" aria-label="What is still missing">
            {checks.map(([name, ok]) => (
              <li key={name} className={ok ? "ready-yes" : ""}><span className="ready-mark">{ok ? <CheckIcon size={12} /> : null}</span>{name}</li>
            ))}
          </ul>
          <p className="start-pick"><AgentIcon provider={agent} size={16} /><span><b>{label}</b><span className="muted">{picked}</span></span></p>
          {message && <p className={message.ok ? "callout" : "callout callout-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
          {confirming ? (
            <div className="callout" role="alert">
              <p>This creates <strong>{folder}</strong> and opens {label} in a new window.</p>
              <div className="composer-buttons">
                <button type="button" className="primary" disabled={busy} onClick={() => run(() => startProject(answers, folder, agent, model || null, agent === "codex" ? null : effort || null), (p) => `Started ${label} in ${p}.`)}>Create and start</button>
                <button type="button" className="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="go-buttons">
              <button type="button" className="primary go-main" disabled={!ready || busy} onClick={() => setConfirming(true)}>Start with {label}</button>
              <button type="button" className="ghost" disabled={!checks[0][1] || !checks[1][1] || busy} onClick={copy}>Copy prompt instead</button>
            </div>
          )}
        </section>
      </aside>
    </form>
  );
}
