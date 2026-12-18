import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { readSession, taskAnswer, taskDecide, type AgentTask, type Message, type Provider, type Question, type TaskItem, type TaskRequest } from "../../api";
import { providerName } from "../Agents";
import { toolLine } from "../../features/tools";

type Block = { kind: "you"; text: string } | { kind: "agent"; text: string; steps: string[] } | { kind: "note"; text: string };

function blocks(items: TaskItem[]): Block[] {
  const out: Block[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.kind === "tool") {
      if (last?.kind === "agent") last.steps.push(item.text);
      else out.push({ kind: "agent", text: "", steps: [item.text] });
    } else if (item.kind === "agent") out.push({ kind: "agent", text: item.text, steps: [] });
    else out.push({ kind: item.kind, text: item.text });
  }
  return out;
}

export function Prose({ text }: { text: string }) {
  const parts = text.split(/```[^\n]*\n?/);
  return (
    <div className="ck-prose">
      {parts.map((part, i) => (i % 2 === 1
        ? <pre key={i} className="ck-code">{part.replace(/\n$/, "")}</pre>
        : part.trim() && <p key={i}>{part.trim()}</p>))}
    </div>
  );
}

function Who({ name }: { name: string }) {
  return <div className="ck-who"><span className="ck-mark" aria-hidden="true" />{name}</div>;
}

function Steps({ steps }: { steps: string[] }) {
  if (steps.length === 0) return null;
  return (
    <ul className="ck-steps" aria-label="What Claude did">
      {steps.map((s, i) => {
        const line = toolLine(s);
        return (
          <li key={i}>
            {line.verb ? <><b>{line.verb}</b><span className={line.mono ? "sh-mono" : ""} title={line.detail}>{line.detail}</span></> : <span title={line.detail}>{line.detail}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function Feed({ children, follow }: { children: ReactNode; follow: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [follow]);
  return (
    <div ref={box} className="ck-feed" onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
      <div className="ck-feed-inner" aria-live="polite">{children}</div>
    </div>
  );
}

export function Approval({ taskId, r, onDone, onError }: { taskId: string; r: TaskRequest; onDone: () => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const shell = r.tool === "Bash" || r.tool === "PowerShell";
  const decide = (allow: boolean) => {
    setBusy(true);
    taskDecide(taskId, r.request_id, allow).then(onDone).catch((e) => { onError(String(e)); setBusy(false); });
  };
  return (
    <section className="ck-card" aria-label={`Claude asks: ${r.summary}`}>
      <header className="ck-card-top">
        <span className="sh-dot sh-need" aria-hidden="true" />
        <b>{r.summary}</b>
        <span className="sh-s sh-t3">· {r.tool}</span>
        {r.destructive && <span className="ck-danger sh-s">Can delete or overwrite files</span>}
      </header>
      <pre className="ck-card-pre">{shell && <span className="sh-t3">$ </span>}{r.detail}</pre>
      <div className="ck-card-act">
        <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => decide(true)}>Allow once</button>
        <button type="button" className="sh-btn" disabled={busy} onClick={() => decide(false)}>Deny</button>
      </div>
    </section>
  );
}

type Pick = { picked: string[]; other: boolean; text: string };

function QuestionBody({ q, value, onChange }: { q: Question; value: Pick; onChange: (p: Pick) => void }) {
  const name = useId();
  const multi = q.multi_select;
  const toggle = (label: string) => onChange(multi
    ? { ...value, picked: value.picked.includes(label) ? value.picked.filter((l) => l !== label) : [...value.picked, label] }
    : { ...value, picked: [label], other: false });
  return (
    <fieldset className="ck-q">
      <legend>
        {q.header && <span className="ck-q-head">{q.header}</span>}
        <span className="ck-q-text">{q.question}</span>
        {multi && <span className="sh-s sh-t3"> Pick any.</span>}
      </legend>
      {q.options.map((o) => (
        <label key={o.label} className={`ck-opt ${value.picked.includes(o.label) ? "ck-opt-on" : ""}`}>
          <input type={multi ? "checkbox" : "radio"} name={name} checked={value.picked.includes(o.label)} onChange={() => toggle(o.label)} />
          <span><span className="ck-opt-label">{o.label}</span>{o.description && <span className="sh-s sh-t3 ck-opt-desc">{o.description}</span>}</span>
        </label>
      ))}
      <label className={`ck-opt ${value.other ? "ck-opt-on" : ""}`}>
        <input type={multi ? "checkbox" : "radio"} name={name} checked={value.other} onChange={() => onChange(multi ? { ...value, other: !value.other } : { picked: [], other: true, text: value.text })} />
        <span className="ck-opt-label">Other</span>
      </label>
      {value.other && <input className="sh-input ck-other" value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} placeholder="Your answer" aria-label={`Your own answer to: ${q.question}`} maxLength={2000} autoFocus />}
    </fieldset>
  );
}

export function QuestionCard({ taskId, r, onDone, onError }: { taskId: string; r: TaskRequest; onDone: () => void; onError: (m: string) => void }) {
  const [picks, setPicks] = useState<Pick[]>(() => r.questions.map(() => ({ picked: [], other: false, text: "" })));
  const [busy, setBusy] = useState(false);
  const answerOf = (p: Pick) => [...p.picked, ...(p.other && p.text.trim() ? [p.text.trim()] : [])].join(", ");
  const ready = r.questions.length > 0 && picks.every((p) => answerOf(p) !== "");
  const submit = () => {
    const answers: Record<string, string> = {};
    r.questions.forEach((q, i) => { answers[q.question] = answerOf(picks[i]); });
    setBusy(true);
    taskAnswer(taskId, r.request_id, answers).then(onDone).catch((e) => { onError(String(e)); setBusy(false); });
  };
  const skip = () => { setBusy(true); taskDecide(taskId, r.request_id, false).then(onDone).catch((e) => { onError(String(e)); setBusy(false); }); };
  return (
    <form className="ck-card" aria-label="Claude has a question" onSubmit={(e) => { e.preventDefault(); if (ready) submit(); }}>
      <header className="ck-card-top">
        <span className="sh-dot sh-need" aria-hidden="true" />
        <b>{r.questions.length > 1 ? `Claude has ${r.questions.length} questions` : "Claude has a question"}</b>
      </header>
      <div className="ck-card-body">
        {r.questions.map((q, i) => <QuestionBody key={i} q={q} value={picks[i]} onChange={(p) => setPicks((all) => all.map((x, n) => (n === i ? p : x)))} />)}
      </div>
      <div className="ck-card-act">
        <button type="submit" className="sh-btn sh-pri" disabled={busy || !ready}>Send answer</button>
        <button type="button" className="sh-btn" disabled={busy} onClick={skip}>Skip</button>
      </div>
    </form>
  );
}

export function TaskThread({ t, onChange, onError }: { t: AgentTask; onChange: () => void; onError: (m: string) => void }) {
  const list = blocks(t.items);
  return (
    <Feed follow={`${t.items.length}:${t.pending.length}:${t.status}`}>
      {list.map((b, i) => (b.kind === "you"
        ? <div key={i} className="ck-you">{b.text}</div>
        : b.kind === "note"
          ? <div key={i} className="ck-note sh-s sh-t3"><span>{b.text}</span></div>
          : (
            <div key={i} className="ck-agent">
              {(i === 0 || list[i - 1].kind !== "agent") && <Who name="Claude" />}
              {b.text && <Prose text={b.text} />}
              <Steps steps={b.steps} />
            </div>
          )))}
      {t.status === "working" && t.pending.length === 0 && <div className="ck-typing sh-s sh-t3" role="status"><span className="ck-pulse" aria-hidden="true" />Claude is working</div>}
      {t.pending.map((r) => (r.kind === "question"
        ? <QuestionCard key={r.request_id} taskId={t.id} r={r} onDone={onChange} onError={onError} />
        : <Approval key={r.request_id} taskId={t.id} r={r} onDone={onChange} onError={onError} />))}
      {t.error && <p className="sh-error" role="alert">{t.error}</p>}
    </Feed>
  );
}

export function SessionThread({ id, provider }: { id: string; provider: Provider }) {
  const [data, setData] = useState<{ messages: Message[]; hidden: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    readSession(id).then((d) => live && setData(d)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [id]);
  return (
    <Feed follow={data}>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {!data && !error && <p className="sh-s sh-t3 ck-center">Reading the conversation…</p>}
      {data?.hidden ? <div className="ck-note sh-s sh-t3"><span>{data.hidden} older messages not shown</span></div> : null}
      {data && data.messages.length === 0 && <p className="sh-s sh-t3 ck-center">No conversation text found for this session.</p>}
      {data?.messages.map((m, i) => (m.role === "you"
        ? <div key={i} className="ck-you">{m.text}</div>
        : <div key={i} className="ck-agent">{(i === 0 || data.messages[i - 1].role !== "agent") && <Who name={providerName(provider)} />}<Prose text={m.text} /></div>))}
    </Feed>
  );
}
