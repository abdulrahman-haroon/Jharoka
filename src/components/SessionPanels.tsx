import { Fragment, useEffect, useMemo, useState } from "react";
import { agentClis, getSettings, handoff, handoffAi, readSession, sessionChanges, setMarks, type Marks, type Message, type SessionRow } from "../api";
import { RunFacts, RunPicker, defaultModel, useRunLabel, vendorOf, type Run, type RunAgent } from "./RunPicker";
import { providerName } from "./Agents";
import { effortName } from "../features/models";
import { SearchIcon, SpinIcon } from "./Icons";
import { tokens } from "../format";

/** Wraps each occurrence of any search word in <mark>. Text stays text: no HTML is built. */
export function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length || !text) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    let hit: { at: number; len: number } | null = null;
    for (const w of words) {
      const at = lower.indexOf(w, i);
      if (at !== -1 && (!hit || at < hit.at)) hit = { at, len: w.length };
    }
    if (!hit) break;
    if (hit.at > i) parts.push(text.slice(i, hit.at));
    parts.push(<mark key={hit.at}>{text.slice(hit.at, hit.at + hit.len)}</mark>);
    i = hit.at + hit.len;
  }
  parts.push(text.slice(i));
  return <>{parts}</>;
}

export function ReadPanel({ id, words }: { id: string; words: string[] }) {
  const [data, setData] = useState<{ messages: Message[]; hidden: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { readSession(id).then(setData).catch((e) => setError(String(e))); }, [id]);
  if (error) return <p className="reply-error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Reading…</p>;
  if (data.messages.length === 0) return <p className="muted">No conversation text found for this session.</p>;
  return (
    <>
      {data.hidden > 0 && <p className="muted">{data.hidden} older messages not shown.</p>}
      <ol className="chat">
        {data.messages.map((m, i) => (
          <li key={i} className={`chat-${m.role}`}>
            <span className="chat-who">{m.role === "you" ? "You" : "Agent"}</span>
            <p><Highlight text={m.text} words={words} /></p>
          </li>
        ))}
      </ol>
    </>
  );
}

export function EditPanel({ s, onSaved }: { s: SessionRow; onSaved: (m: Marks) => void }) {
  const [name, setName] = useState(s.marks.name);
  const [tags, setTags] = useState(s.marks.tags.join(", "));
  const [note, setNote] = useState(s.marks.note);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="panel-form"
      onSubmit={(e) => {
        e.preventDefault();
        setMarks(s.id, { ...s.marks, name, note, tags: tags.split(",") }).then(onSaved).catch((err) => setError(String(err)));
      }}
    >
      <input className="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name for this session (empty = the agent's title)" aria-label="Name" maxLength={80} autoFocus />
      <input className="text" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, separated by commas" aria-label="Tags" />
      <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Notes (included in handoffs)" aria-label="Notes" maxLength={4000} />
      <div className="confirm-actions"><button className="primary" type="submit">Save</button></div>
      {error && <p className="reply-error" role="alert">{error}</p>}
    </form>
  );
}

type From = { agent: RunAgent; model: string; effort?: string };

export function HandoffPanel({ id, from, onStart }: { id: string; from: From; onStart?: (brief: string, run: Run) => void }) {
  const [free, setFree] = useState<string | null>(null);
  const [ai, setAi] = useState<string | null>(null);
  const [tab, setTab] = useState<"free" | "ai">("free");
  const [status, setStatus] = useState("");
  const [cost, setCost] = useState(0);
  const [writing, setWriting] = useState(false);
  const [installed, setInstalled] = useState<RunAgent[]>(["claude"]);
  const [local, setLocal] = useState(false);
  const [next, setNext] = useState<Run>(() => (from.agent === "claude" ? { agent: "claude", model: from.model || "sonnet", effort: from.effort ?? "" } : { agent: "claude", model: "sonnet", effort: "" }));
  const [writer, setWriter] = useState<Run>({ agent: "claude", model: defaultModel("claude"), effort: "low" });
  const label = useRunLabel();
  useEffect(() => {
    handoff(id).then(setFree).catch((e) => setStatus(String(e)));
    handoffAi(id, false, "claude", "sonnet", "").then((r) => setCost(r.tokens)).catch(() => {});
    agentClis().then((all) => setInstalled(all.filter((c) => c.installed).map((c) => c.id as RunAgent))).catch(() => {});
    getSettings().then((s) => setLocal((s.local_models ?? []).length > 0), () => {});
  }, [id]);
  const write = () => {
    setWriting(true);
    setStatus("");
    handoffAi(id, true, writer.agent, writer.model, writer.effort).then((r) => {
      setAi(r.text);
      setStatus(`Written by ${label(writer)}${r.tokens > 0 ? `, about ${tokens(r.tokens)} tokens` : ""}.`);
    }).catch((e) => setStatus(String(e))).finally(() => setWriting(false));
  };
  if (free === null) return <p className="muted">{status || "Writing the brief…"}</p>;
  const written = tab === "ai" && ai !== null;
  const text = written ? ai : free;
  const fromName = label({ agent: from.agent, model: from.model, effort: "" }).split(" · ");
  return (
    <>
      <RunFacts label="From" agent={fromName[0]} model={fromName[1]} effort={from.agent === "local" ? "Not used" : from.effort === undefined ? "Not recorded" : effortName(from.effort)} />
      {onStart && <RunPicker label="Continue in" value={next} agents={local ? [...installed, "local"] : installed} onChange={setNext} />}
      <div className="hp-card">
        <div className="hp-tabs" role="tablist" aria-label="Which brief">
          {([["free", "Quick brief", "Free"], ["ai", "✦ Written by AI", "Uses tokens"]] as const).map(([key, name, price]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className="hp-tab" onClick={() => setTab(key)}>{name} <span className="hp-price">{price}</span></button>)}
        </div>
        {tab === "ai" && (
          <div className="hp-ai">
            <RunPicker label="Written by" value={writer} agents={installed} onChange={setWriter} />
            <div className="hp-go">
              <span className="sh-s sh-t2">{cost > 0 ? `About ${tokens(cost)} tokens` : "Uses tokens"} on your {providerName(writer.agent as "claude")} account. The conversation is sent to {vendorOf(writer.agent)}.</span>
              <button type="button" className="sh-btn sh-pri" disabled={writing} onClick={write}>{writing ? <><SpinIcon size={13} />Writing…</> : ai === null ? "✦ Write the brief" : "✦ Write it again"}</button>
            </div>
          </div>
        )}
        {(tab === "free" || written) && <textarea rows={10} value={text} onChange={(e) => (written ? setAi : setFree)(e.target.value)} aria-label="Handoff brief" />}
      </div>
      <div className="confirm-actions">
        <span className="muted" role="status">{status || "Check it for passwords or keys. You can edit it."}</span>
        <span className="sh-grow" />
        <button type="button" className={onStart ? "sh-btn" : "primary"} onClick={() => navigator.clipboard.writeText(text).then(() => setStatus("Copied."), () => setStatus("Couldn't copy. Select the text and press Ctrl+C."))}>Copy</button>
        {onStart && <button type="button" className="sh-btn sh-pri" onClick={() => onStart(text, next)}>Start in {label(next)}</button>}
      </div>
    </>
  );
}

export function FilesPanel({ id }: { id: string }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { sessionChanges(id).then(setFiles).catch((e) => setError(String(e))); }, [id]);
  if (error) return <p className="reply-error" role="alert">{error}</p>;
  if (!files) return <div className="loading"><span className="loading-bar" /></div>;
  if (files.length === 0) return <p className="muted">No files edited with Claude's edit tools. Changes made by shell commands aren't tracked.</p>;
  return (
    <>
      <p className="muted">{files.length} file{files.length === 1 ? "" : "s"} Claude's edit tools touched or tried to. Shell commands aren't tracked.</p>
      <ul className="changed">{files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
    </>
  );
}


const DAY = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const LONG = 700;

function Bubble({ m, words }: { m: Message; words: string[] }) {
  const [open, setOpen] = useState(false);
  const long = m.text.length > LONG && !open && !words.length;
  return (
    <li className={`chat-${m.role}`}>
      <span className="chat-who">{m.role === "you" ? "You" : "Agent"}{m.at && <span className="chat-time"> · {new Date(m.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>}</span>
      <p><Highlight text={long ? `${m.text.slice(0, LONG)}…` : m.text} words={words} /></p>
      {m.text.length > LONG && !words.length && <button type="button" className="link-btn" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</button>}
    </li>
  );
}

/** The whole conversation, searchable, with day headings and long messages folded. */
export function HistoryPanel({ id }: { id: string }) {
  const [data, setData] = useState<{ messages: Message[]; hidden: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => { readSession(id).then(setData).catch((e) => setError(String(e))); }, [id]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => (data?.messages ?? []).filter((m) => words.every((w) => m.text.toLowerCase().includes(w))), [data, query]);
  if (error) return <p className="reply-error" role="alert">{error}</p>;
  if (!data) return <p className="muted">Reading…</p>;
  if (data.messages.length === 0) return <p className="muted">No conversation text found for this session.</p>;
  let lastDay = "";
  return (
    <>
      <div className="gh-filters">
        <label className="search gh-search"><SearchIcon size={15} /><input type="search" placeholder="Search this conversation" aria-label="Search this conversation" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <span className="muted">{shown.length} of {data.messages.length} messages{data.hidden > 0 ? ` · ${data.hidden} older not shown` : ""}</span>
      </div>
      <ol className="chat chat-page">
        {shown.map((m, i) => {
          const day = m.at ? DAY.format(new Date(m.at)) : "";
          const heading = day && day !== lastDay ? day : null;
          if (day) lastDay = day;
          return (
            <Fragment key={i}>
              {heading && <li className="chat-day" aria-hidden="true">{heading}</li>}
              <Bubble m={m} words={words} />
            </Fragment>
          );
        })}
      </ol>
    </>
  );
}
