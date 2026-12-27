import { Fragment, useEffect, useMemo, useState } from "react";
import { handoff, readSession, sessionChanges, setMarks, type Marks, type Message, type SessionRow } from "../api";
import { SearchIcon } from "./Icons";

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

export function HandoffPanel({ id, onStart }: { id: string; onStart?: (brief: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  useEffect(() => { handoff(id).then(setText).catch((e) => setStatus(String(e))); }, [id]);
  if (text === null) return <p className="muted">{status || "Writing the brief…"}</p>;
  return (
    <>
      <p className="muted">Check it for passwords or keys, edit if you like, then paste it into the other agent.</p>
      <textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label="Handoff brief" />
      <div className="confirm-actions">
        <span className="muted" role="status">{status}</span>
        <button className={onStart ? "sh-btn" : "primary"} onClick={() => navigator.clipboard.writeText(text).then(() => setStatus("Copied."), () => setStatus("Couldn't copy. Select the text and press Ctrl+C."))}>Copy</button>
        {onStart && <button className="sh-btn sh-pri" onClick={() => onStart(text)}>Start a new chat with it</button>}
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
