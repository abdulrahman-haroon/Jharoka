import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { readAgentThread, readSessionThread, chatMedia, chatPath, sessionImages, taskAllowAll, taskAnswer, taskDecide, type AgentTask, type Provider, type ThreadMessage, type Question, type TaskItem, type TaskRequest } from "../../api";
import { AgentIcon, providerName } from "../Agents";
import { Markdown, OpenPath } from "../../features/Markdown";
import { openCode } from "../../features/code";
import { fileFor, imagesFor, splitAttached, splitFiles, withoutPastedPaths } from "../../features/sentImages";
import { useLightbox, type Open } from "../Lightbox";
import { blobUrl } from "../Media";
import { toolLine } from "../../features/tools";
import { ChevronIcon, InfoIcon } from "../Icons";
import { parseReview } from "../../features/review";
import { ReviewCard } from "./ReviewCard";

type Block = { kind: "you"; text: string; sent?: Sent } | { kind: "agent"; text: string; steps: TaskItem[] } | { kind: "note"; text: string; sent?: Sent };

type Sent = { id: string; at: string; count: number };
type Item = TaskItem & { sent?: Sent };

function blocks(items: Item[]): Block[] {
  const out: Block[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.kind === "tool") {
      if (last?.kind === "agent") last.steps.push(item);
      else out.push({ kind: "agent", text: "", steps: [item] });
    } else if (item.kind === "agent") out.push({ kind: "agent", text: item.text, steps: [] });
    else out.push({ kind: item.kind, text: item.text, sent: item.sent });
  }
  return out;
}

export function Prose({ text }: { text: string }) {
  return <Markdown text={text} />;
}

function Who({ name, provider }: { name: string; provider: string }) {
  return <div className="ck-who"><AgentIcon provider={provider as AgentTask["agent"]} />{name}</div>;
}

function Call({ input, output }: { input?: string; output?: string }) {
  const [open, setOpen] = useState(false);
  if (!input && !output) return null;
  return (
    <button type="button" className={`ck-call sh-mono ${open ? "ck-call-open" : ""}`} aria-expanded={open} onClick={() => { if (!window.getSelection()?.toString()) setOpen(!open); }}>
      {input && <span className="ck-io"><em>IN</em><span>{input}</span></span>}
      {output && <span className="ck-io"><em>OUT</em><span>{output}</span></span>}
    </button>
  );
}

function Steps({ steps }: { steps: TaskItem[] }) {
  const openPath = useContext(OpenPath);
  if (steps.length === 0) return null;
  return (
    <ul className="ck-steps" aria-label="Steps taken">
      {steps.map((s, i) => {
        const line = toolLine(s.text);
        const path = line.path;
        return (
          <li key={i}>
            <div className="ck-step">
              {line.verb && <b>{line.verb}</b>}
              {path && openPath
                ? <button type="button" className="ck-file sh-mono" title={path} onClick={() => openPath(path)}>{path.split(/[\\/]/).pop()}</button>
                : <span className={line.mono && !s.note ? "sh-mono" : ""} title={line.detail}>{s.note || line.detail}</span>}
            </div>
            <Call input={s.input} output={s.output} />
          </li>
        );
      })}
    </ul>
  );
}

function usePaths(id: string) {
  const lightbox = useLightbox();
  const [error, setError] = useState("");
  const open = (path: string) => {
    setError("");
    chatPath(id, path).then(async (t) => {
      if (t.media) lightbox.open(blobUrl(await chatMedia(id, path), t.media), path, t.media);
      else if (t.project && t.file) openCode({ project: t.project, path: t.file });
      else if (t.text !== null) lightbox.open(t.truncated ? `${t.text}\n\n[Only the first 512 KB is shown]` : t.text, path, "text/plain");
    }).catch((e) => setError(String(e)));
  };
  const alert = error && <div className="ck-err" role="alert"><InfoIcon size={16} /><span>{error}</span><button type="button" className="sh-btn sh-ghost" onClick={() => setError("")}>Dismiss</button></div>;
  return { lightbox, open: id ? open : null, alert };
}

const places = new Map<string, number>();

export function Feed({ children, follow, at = "" }: { children: ReactNode; follow: unknown; at?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const want = useRef<number | undefined>(undefined);
  const pinned = useRef(true);
  const place = () => `${at}@${box.current!.offsetWidth}`;
  const lastTop = useRef(0);
  const touched = useRef(0);
  const touch = () => { touched.current = Date.now(); want.current = undefined; };
  const hold = () => {
    touched.current = Infinity;
    want.current = undefined;
    window.addEventListener("pointerup", touch, { once: true });
  };
  const [away, setAway] = useState({ top: false, bottom: false });

  const measure = () => {
    const el = box.current;
    if (!el || want.current !== undefined) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    const byUser = Date.now() - touched.current < 1000;
    pinned.current = (gap < 80 && (byUser || pinned.current)) || (pinned.current && (!byUser || el.scrollTop >= lastTop.current));
    lastTop.current = el.scrollTop;
    if (at && pinned.current) places.delete(place());
    else if (at) places.set(place(), el.scrollTop);
    const next = { top: el.scrollTop > 600, bottom: gap > 240 };
    setAway((cur) => (cur.top === next.top && cur.bottom === next.bottom ? cur : next));
  };
  const toBottom = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const restore = () => {
    const el = box.current;
    if (!el || want.current === undefined || el.scrollHeight - el.clientHeight < want.current) return;
    el.scrollTop = want.current;
    want.current = undefined;
  };

  useEffect(() => { if (pinned.current) toBottom(); }, [follow]);
  useEffect(() => {
    const thread = box.current?.closest(".ck-thread");
    const latest = () => { want.current = undefined; pinned.current = true; toBottom(); };
    thread?.addEventListener("ck-sent", latest);
    return () => thread?.removeEventListener("ck-sent", latest);
  }, []);
  useEffect(() => {
    const content = inner.current;
    if (!content) return;
    want.current = places.get(place());
    pinned.current = want.current === undefined;
    if (pinned.current) toBottom();
    else restore();
    const watch = new ResizeObserver(() => { restore(); if (pinned.current) toBottom(); measure(); });
    watch.observe(content);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const jump = (top: boolean) => {
    const el = box.current;
    if (!el) return;
    want.current = undefined;
    pinned.current = !top;
    el.scrollTo({ top: top ? 0 : el.scrollHeight, behavior: "smooth" });
  };

  return (
    <div className="ck-feed-wrap">
      <div ref={box} className="ck-feed" onScroll={measure} onWheel={touch} onTouchMove={touch} onKeyDown={touch} onPointerDown={hold}>
        <div ref={inner} className="ck-feed-inner" aria-live="polite">{children}</div>
      </div>
      <div className="ck-jumps">
        {away.top && <button type="button" className="ck-jump" onClick={() => jump(true)} aria-label="Jump to the start of the chat" title="Jump to the start"><ChevronIcon size={14} up /></button>}
        {away.bottom && <button type="button" className="ck-jump" onClick={() => jump(false)} aria-label="Jump to the latest message" title="Jump to the latest message"><ChevronIcon size={14} /></button>}
      </div>
    </div>
  );
}

export function Approval({ taskId, agent, allowAll, r, onDone, onError }: { taskId: string; agent?: Provider; allowAll?: boolean; r: TaskRequest; onDone: () => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const shell = r.tool === "Bash" || r.tool === "PowerShell";
  const decide = (allow: boolean) => {
    setBusy(true);
    taskDecide(taskId, r.request_id, allow).then(onDone).catch((e) => { onError(String(e)); setBusy(false); });
  };
  return (
    <section className="ck-card" aria-label={`${providerName(agent ?? "claude")} asks: ${r.summary}`}>
      <header className="ck-card-top">
        <span className="sh-dot sh-need" aria-hidden="true" />
        <b>{r.summary}</b>
        <span className="sh-s sh-t3">· {r.tool}</span>
        {r.destructive && <span className="ck-danger sh-s">{r.outside ? "Deletes outside this project folder" : "Can delete or overwrite files"}</span>}
      </header>
      <pre className="ck-card-pre">{shell && <span className="sh-t3">$ </span>}{r.detail}</pre>
      <div className="ck-card-act">
        <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => decide(true)}>Allow once</button>
        <button type="button" className="sh-btn" disabled={busy} onClick={() => decide(false)}>Deny</button>
        {allowAll
          ? <span className="sh-s sh-t3">Allow all is on. This one still needs your click.</span>
          : <button type="button" className="sh-btn" disabled={busy} title="Stops asking for this chat. Forced pushes and paid tools still ask." onClick={() => { setBusy(true); taskAllowAll(taskId).then(() => { setBusy(false); onDone(); }).catch((e) => { onError(String(e)); setBusy(false); }); }}>Allow all in this chat</button>}
      </div>
    </section>
  );
}

export type Pick = { picked: string[]; other: boolean; text: string };
export const noPick = (): Pick => ({ picked: [], other: false, text: "" });
export const answerOf = (p: Pick) => [...p.picked, ...(p.other && p.text.trim() ? [p.text.trim()] : [])].join(", ");

export function QuestionBody({ q, value, onChange }: { q: Question; value: Pick; onChange: (p: Pick) => void }) {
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
  const [picks, setPicks] = useState<Pick[]>(() => r.questions.map(noPick));
  const [busy, setBusy] = useState(false);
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

function SentFiles({ id, names, onOpen }: { id: string; names: string[]; onOpen: (src: string, alt: string, type?: string) => void }) {
  if (names.length === 0) return null;
  return (
    <ul className="ck-you-files" aria-label="Attached files">
      {names.map((name, i) => {
        const can = !!fileFor(id, name);
        return (
          <li key={i}>
            <button type="button" className="attach-file" disabled={!can} title={can ? `Open ${name}` : `${name} can't be previewed here`} onClick={() => { const file = fileFor(id, name); if (file) onOpen(blobUrl(file.data, file.type), name, file.type); }}>
              <b>{name.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE"}</b>
              <span>{name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function YouBubble({ taskId, text, sent, onOpen }: { taskId: string; text: string; sent?: Sent; onOpen: Open }) {
  const attached = splitAttached(text);
  const { body, names } = splitFiles(attached.body);
  const { count } = attached;
  const shown = imagesFor(taskId, body);
  return (
    <div className="ck-you">
      {shown.length > 0 && (
        <ul className="ck-you-images" aria-label="Attached images">
          {shown.map((img, i) => (
            <li key={i}><button type="button" className="attach-open" onClick={() => onOpen(img.src, img.name, undefined, shown)} aria-label={`View ${img.name} full size`} title="Click to enlarge"><img src={img.src} alt={img.name} /></button></li>
          ))}
        </ul>
      )}
      {sent && <SentPictures id={sent.id} at={sent.at} count={sent.count} onOpen={onOpen} />}
      {withoutPastedPaths(body)}
      <SentFiles id={taskId} names={names} onOpen={onOpen} />
      {count > 0 && shown.length === 0 && <div className="ck-you-note sh-s sh-t3">{count} image{count === 1 ? "" : "s"} attached</div>}
    </div>
  );
}

function earlierItems(id: string, messages: ThreadMessage[], before: number): Item[] {
  const out: Item[] = [];
  for (const m of messages) {
    if (!(Date.parse(m.at) < before)) continue;
    if (m.role === "you") out.push({ kind: "you", text: m.text, sent: m.images > 0 ? { id, at: m.at, count: m.images } : undefined });
    else {
      if (m.text) out.push({ kind: "agent", text: m.text });
      out.push(...m.steps);
    }
  }
  return out.length ? [...out, { kind: "note", text: "Continued here" }] : out;
}

export function TaskThread({ t, onChange, onError, onFix }: { t: AgentTask; onChange: () => void; onError: (m: string) => void; onFix?: (text: string) => Promise<unknown> }) {
  const [before, setBefore] = useState<Item[]>([]);
  useEffect(() => {
    if (!t.resumed) { setBefore([]); return; }
    let alive = true;
    readSessionThread(t.resumed).then((r) => { if (alive) setBefore(earlierItems(t.resumed!, r.messages, Date.parse(t.started))); }).catch(() => {});
    return () => { alive = false; };
  }, [t.resumed, t.started]);
  const list = blocks([...before, ...t.items]);
  const reviews = list.map((b) => (b.kind === "note" ? parseReview(b.text) : null));
  const lastAsk = list.reduce((at, b, i) => (b.kind === "you" ? i : at), -1);
  const passed = (i: number) => list[i]?.kind === "note" && list[i].text === "Checks passed.";
  const { lightbox, open, alert } = usePaths(t.session_id ?? t.resumed ?? "");
  return (
    <OpenPath.Provider value={open}>
    <Feed key={t.id} at={t.id} follow={`${t.items.length}:${t.pending.length}:${t.status}`}>
      {lightbox.node}
      {list.map((b, i) => (b.kind === "you"
        ? <YouBubble key={i} taskId={t.id} text={b.text} sent={b.sent} onOpen={lightbox.open} />
        : reviews[i]
          ? <ReviewCard key={i} review={reviews[i]!} passed={passed(i + 1)} fresh={i > lastAsk} onFix={onFix} />
        : b.kind === "note"
          ? passed(i) && reviews[i - 1] ? null : <div key={i} className="ck-note sh-s sh-t3"><span>{b.text}</span></div>
          : (
            <div key={i} className="ck-agent">
              {(i === 0 || list[i - 1].kind !== "agent") && <Who name={providerName(t.agent)} provider={t.agent} />}
              {b.text && <Prose text={b.text} />}
              <Steps steps={b.steps} />
            </div>
          )))}
      {t.status === "working" && t.pending.length === 0 && <div className="ck-typing sh-s sh-t3" role="status"><span className="ck-pulse" aria-hidden="true" />{providerName(t.agent)} is working{t.agent === "local" && !t.items.some((i) => i.kind === "agent") ? ". The first reply waits for the model to load into memory, which can take a minute." : ""}</div>}
      {t.pending.map((r) => (r.kind === "question"
        ? <QuestionCard key={r.request_id} taskId={t.id} r={r} onDone={onChange} onError={onError} />
        : <Approval key={r.request_id} taskId={t.id} agent={t.agent} allowAll={t.allow_all} r={r} onDone={onChange} onError={onError} />))}
      {t.error && <p className="sh-error" role="alert">{t.error}</p>}
      {alert}
    </Feed>
    </OpenPath.Provider>
  );
}

function SentPictures({ id, at, count, onOpen }: { id: string; at: string; count: number; onOpen: Open }) {
  const [shown, setShown] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    sessionImages(id, at).then((s) => alive && setShown(s)).catch(() => alive && setShown([]));
    return () => { alive = false; };
  }, [id, at]);
  if (shown?.length === 0) return <div className="ck-you-note sh-s sh-t3">{count} image{count === 1 ? "" : "s"} attached, no longer available</div>;
  return (
    <ul className="ck-you-images" aria-label="Attached images">
      {shown?.map((src, i) => (
        <li key={i}><button type="button" className="attach-open" onClick={() => onOpen(src, `Image ${i + 1}`, undefined, shown.map((s, n) => ({ src: s, name: `Image ${n + 1}` })))} aria-label={`View image ${i + 1} full size`} title="Click to enlarge"><img src={src} alt={`Image ${i + 1}`} /></button></li>
      ))}
    </ul>
  );
}

const LIVE_REFRESH_MS = 3000;

export function SessionThread({ id, provider, running, agent }: { id: string; provider: Provider; running: boolean; agent?: string }) {
  const [data, setData] = useState<{ messages: ThreadMessage[]; hidden: number } | null>(null);
  const [error, setError] = useState("");
  const paths = usePaths(id);
  const { lightbox } = paths;
  useEffect(() => { setData(null); }, [id, agent]);
  useEffect(() => {
    let alive = true;
    setError("");
    const load = () => (agent ? readAgentThread(id, agent) : readSessionThread(id)).then((d) => alive && setData(d)).catch((e) => alive && setError(String(e)));
    load();
    const timer = running ? setInterval(load, LIVE_REFRESH_MS) : undefined;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [id, running, agent]);
  return (
    <OpenPath.Provider value={paths.open}>
    <Feed key={`${id}:${agent ?? ""}`} at={`${id}:${agent ?? ""}`} follow={data}>
      {lightbox.node}
      {error && <p className="sh-error" role="alert">{error}</p>}
      {!data && !error && <p className="sh-s sh-t3 ck-center">Reading the conversation…</p>}
      {data?.hidden ? <div className="ck-note sh-s sh-t3"><span>{data.hidden} older messages not shown</span></div> : null}
      {data && data.messages.length === 0 && <p className="sh-s sh-t3 ck-center">No conversation text found for this session.</p>}
      {data?.messages.map((m, i) => (m.role === "you"
        ? <div key={i} className="ck-you">{agent && <span className="sh-cap ck-task">Task given</span>}{!agent && m.images > 0 && <SentPictures id={id} at={m.at} count={m.images} onOpen={lightbox.open} />}{withoutPastedPaths(splitFiles(m.text).body)}<SentFiles id={id} names={splitFiles(m.text).names} onOpen={lightbox.open} /></div>
        : <div key={i} className="ck-agent">{(i === 0 || data.messages[i - 1].role !== "agent") && <Who name={providerName(provider)} provider={provider} />}{m.text && <Prose text={m.text} />}{m.steps.length > 0 && <Steps steps={m.steps} />}</div>))}
      {paths.alert}
    </Feed>
    </OpenPath.Provider>
  );
}
