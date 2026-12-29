import { useEffect, useRef, useState } from "react";
import { localCancel, localLoad, localOpen, localPull, localRemove, localSearch, localShow, localStatus, type LocalFound, type LocalModel, type LocalStatus } from "../api";
import { AlertIcon, CheckIcon } from "../components/Icons";

const PICKS = [
  { name: "qwen3.5:9b", size: "6.6 GB", note: "Small all-rounder. A good first download.", community: false },
  { name: "huihui_ai/qwen3.5-abliterated:9b", size: "6.6 GB", note: "The same size with most refusals removed.", community: true },
  { name: "huihui_ai/glm-4.7-flash-abliterated:q4_K_S", size: "17 GB", note: "Stronger, most refusals removed. Needs about 32 GB of memory.", community: true },
  { name: "huihui_ai/devstral-abliterated:24b", size: "14 GB", note: "Made for coding agents, most refusals removed.", community: true },
  { name: "qwen3-coder:30b", size: "19 GB", note: "Coding model. Needs about 32 GB of memory.", community: false },
  { name: "gpt-oss:20b", size: "14 GB", note: "OpenAI's open model, for reasoning and code.", community: false },
];

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

const span = (seconds: number) => {
  const s = Math.round(seconds);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

const STEPS = ["Download", "Check the file", "Set up"];
const stepOf = (status: string) => (status.startsWith("verifying") ? 1 : status.startsWith("writing") || status.startsWith("removing") || status === "preparing" ? 2 : 0);

function Download({ pull, onPause, onResume, onCancel }: { pull: LocalStatus["pull"]; onPause: () => void; onResume: () => void; onCancel: () => void }) {
  const step = stepOf(pull.status);
  const loading = pull.running && step === 0 && pull.total > 0;
  const samples = useRef<{ at: number; done: number }[]>([]);
  const began = useRef({ step, at: Date.now() });
  if (began.current.step !== step) began.current = { step, at: Date.now() };
  if (!loading) samples.current = [];
  else {
    const now = Date.now();
    samples.current = [...samples.current.filter((s) => now - s.at < 15000 && s.done <= pull.done), { at: now, done: pull.done }];
  }
  const first = samples.current[0];
  const seconds = first ? (Date.now() - first.at) / 1000 : 0;
  const speed = seconds > 2 ? (pull.done - first.done) / seconds : 0;
  const percent = pull.total ? Math.floor((pull.done / pull.total) * 100) : 0;
  const measured = step === 0 && pull.total > 0;
  const title = pull.paused ? "Paused" : !pull.running ? "Did not finish" : step === 0 ? "Downloading" : step === 1 ? "Checking the file" : "Setting it up";
  const detail = !pull.running && !pull.paused ? pull.error
    : measured ? [`${gb(pull.done)} of ${gb(pull.total)}`, speed > 0 ? `${(speed / 1e6).toFixed(1)} MB/s` : "", speed > 0 ? `about ${span((pull.total - pull.done) / speed)} left` : pull.paused ? "" : "working out the time…"].filter(Boolean).join(" · ")
    : step === 0 ? "Contacting the model library…"
    : `Still working, please wait · ${span((Date.now() - began.current.at) / 1000)} so far. Large models can take a few minutes.`;
  return (
    <section className="card" aria-live="polite">
      <div className="card-head">
        <h2 className="card-title">{title}: {pull.name}</h2>
        <span className="lm-actions">
          {pull.running && step === 0 && <button type="button" className="sh-btn" onClick={onPause}>Pause</button>}
          {!pull.running && <button type="button" className="sh-btn sh-pri" onClick={onResume}>{pull.paused ? "Resume" : "Try again"}</button>}
          {(step === 0 || !pull.running) && <button type="button" className="sh-btn" onClick={onCancel}>{pull.running || pull.paused ? "Cancel" : "Dismiss"}</button>}
        </span>
      </div>
      {(pull.running || pull.paused) && (
        <>
          <div className="lm-progress">
            <div className={`lm-track ${measured ? "" : "lm-busy"} ${pull.paused ? "lm-paused" : ""}`} role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={measured ? percent : undefined}>
              <i style={measured ? { width: `${percent}%` } : undefined} />
            </div>
            {measured && <b>{percent}%</b>}
          </div>
          <ol className="lm-steps">{STEPS.map((s, i) => <li key={s} className={i < step ? "lm-past" : i === step ? "lm-now" : ""} aria-current={i === step ? "step" : undefined}>{i < step && <CheckIcon size={11} />}{s}</li>)}</ol>
        </>
      )}
      <p className="muted small">{detail}</p>
    </section>
  );
}

export function LocalView() {
  const [status, setStatus] = useState<LocalStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [removing, setRemoving] = useState("");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<LocalFound[] | null>(null);
  const [searching, setSearching] = useState(false);
  const refresh = () => localStatus().then(setStatus, (e) => setError(String(e)));
  const pulling = !!status?.pull.running;
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, pulling ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [pulling]);

  const act = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(String(e));
    }
    setBusy("");
    await refresh();
  };
  const download = (model: string) => act(`pull ${model}`, () => localPull(model.trim().replace(/^ollama (run|pull) /, "")));
  const search = async () => {
    setSearching(true);
    setError("");
    try {
      setFound(await localSearch(query));
    } catch (e) {
      setError(String(e));
    }
    setSearching(false);
  };

  if (!status) return <div className="settings-body"><p className="muted" role="status">{error || "Looking for Ollama…"}</p></div>;

  const installed = new Set(status.models.map((m) => m.name));
  const pull = status.pull;
  const checks: [boolean, string, string][] = [
    [status.patched, `Ollama ${status.version} is up to date enough`, `Ollama ${status.version} has a known security hole. Update it.`],
    [!status.exposed, "Only this computer can reach Ollama", "Other computers on your network can reach Ollama. Turn off network access in Ollama's settings."],
  ];
  const row = (m: LocalModel) => {
    const shown = status.shown.includes(m.name) && m.ready;
    const loading = busy === `load ${m.name}`;
    return (
      <li key={m.name} className="lm-row">
        <div className="lm-name">
          <b>{m.name}</b>
          <span className="muted small">
            {gb(m.bytes)}{m.name.includes("/") ? " · community upload" : ""}
            {!m.tools ? " · no tool support, can't run as an agent" : m.loaded ? " · loaded, replies start right away" : ""}
          </span>
        </div>
        <label className="lm-toggle small">
          <span className="switch"><input type="checkbox" role="switch" checked={shown} disabled={!m.tools || !!busy} onChange={(e) => void act(`show ${m.name}`, () => localShow(m.name, e.target.checked))} /><span aria-hidden="true" /></span>
          Show in model picker
        </label>
        {removing === m.name ? (
          <span className="lm-actions">
            <button type="button" className="sh-btn lm-danger" onClick={() => { setRemoving(""); void act(`remove ${m.name}`, () => localRemove(m.name)); }}>Delete {gb(m.bytes)}</button>
            <button type="button" className="sh-btn" onClick={() => setRemoving("")}>Keep</button>
          </span>
        ) : (
          <span className="lm-actions">
            <button type="button" className="sh-btn" disabled={!!busy} title={m.loaded ? "Free the memory this model uses" : "Load it now so the first reply is not slow. It uses memory until you unload it."} onClick={() => void act(`load ${m.name}`, () => localLoad(m.name, !m.loaded))}>
              {loading ? <><i className="lm-spin" aria-hidden="true" />{m.loaded ? "Unloading…" : "Loading…"}</> : m.loaded ? "Unload" : "Load now"}
            </button>
            <button type="button" className="sh-btn" disabled={!!busy} onClick={() => setRemoving(m.name)}>Delete</button>
          </span>
        )}
      </li>
    );
  };
  const offer = (model: string, detail: string) => (
    <li key={model} className="lm-row">
      <div className="lm-name"><b>{model}</b><span className="muted small">{detail}</span></div>
      {installed.has(model) ? <span className="pill pill-ok">Downloaded</span> : <button type="button" className="ghost" disabled={!status.running || pulling} onClick={() => void download(model)}>Download</button>}
    </li>
  );

  return (
    <div className="settings-body lm">
      {!status.running && (
        <section className="card">
          <h2 className="card-title">Ollama isn't running</h2>
          <p className="muted">Local models run in Ollama, a free program. Install it, start it, and this page picks it up.</p>
          <div className="setup-actions"><button type="button" className="primary" onClick={() => void localOpen(false)}>Get Ollama</button></div>
        </section>
      )}
      {error && <p className="lm-error" role="alert"><AlertIcon size={13} />{error}</p>}
      {(pull.running || pull.paused || pull.error) && <Download key={pull.name} pull={pull} onPause={() => void act("pause", () => localCancel(true))} onResume={() => void download(pull.name)} onCancel={() => void act("cancel", () => localCancel())} />}
      {status.running && (
        <>
          <section className="card">
            <h2 className="card-title">On this computer</h2>
            {status.models.length === 0 ? <p className="muted">No models yet. Download one below.</p> : <ul className="lm-list">{status.models.map(row)}</ul>}
            <p className="muted small">Claude Code does the work (reading files, running commands) and the model on this computer does the thinking, through Ollama. Your prompts are not sent to Anthropic. To store models on another drive, change "Model location" in Ollama's settings before downloading.</p>
          </section>
          <section className="card">
            <h2 className="card-title">Safety checks</h2>
            <ul className="lm-checks">
              {checks.map(([ok, good, bad]) => <li key={good} className={ok ? "lm-ok" : "lm-bad"}>{ok ? <CheckIcon size={13} /> : <AlertIcon size={13} />}{ok ? good : bad}</li>)}
              <li className="lm-ok"><CheckIcon size={13} />Cloud models are hidden, and local chats always ask before running commands</li>
            </ul>
            <p className="muted small">These checks lower the risk but can't rule it out. A model can still suggest something harmful, so read each command before you allow it. Commands you allow can reach the internet.</p>
          </section>
        </>
      )}
      <section className="card">
        <h2 className="card-title">Download a model</h2>
        <p className="muted small">Smaller models than Claude, and weaker at long tasks. Downloads are large.</p>
        <ul className="lm-list">{PICKS.map((p) => offer(p.name, `${p.size} · ${p.note}${p.community ? " Community upload." : ""}`))}</ul>
        <form className="lm-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void download(name); }}>
          <input className="sh-input" aria-label="Model name" placeholder="Any Ollama name, e.g. llama3.2:3b" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="ghost" disabled={!status.running || pulling || !name.trim()}>Download</button>
          <button type="button" className="ghost" onClick={() => void localOpen(true)}>Browse ollama.com</button>
        </form>
      </section>
      <section className="card">
        <h2 className="card-title">Search Hugging Face</h2>
        <p className="muted small">Anyone can upload there, so prefer publishers with many downloads. Some uploads don't support tools and won't work as an agent.</p>
        <form className="lm-form" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <input className="sh-input" aria-label="Search Hugging Face" placeholder="e.g. abliterated coder" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="submit" className="ghost" disabled={searching || !query.trim()}>{searching ? "Searching…" : "Search"}</button>
        </form>
        {found && (found.length === 0 ? <p className="muted small">Nothing found.</p> : <ul className="lm-list">{found.map((f) => offer(f.name, `${f.downloads.toLocaleString()} downloads`))}</ul>)}
      </section>
    </div>
  );
}
