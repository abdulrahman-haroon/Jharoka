import { useEffect, useState, type ReactNode } from "react";
import { focusSession, lastReply as readLastReply, markSessionChecked, taskWorktreeAccept, taskWorktreeDiscard, type AgentTask } from "../../api";
import { askOf, isCommand, wants, type Ask } from "../../features/ask";
import { toolLine } from "../../features/tools";
import { lastReply, reviewKey } from "../../features/workspace";
import type { Item, Section } from "../../features/worklist";
import { money } from "../../format";
import { providerName } from "../Agents";
import { useChanges } from "../cockpit/Inspector";
import { answerOf, noPick, Prose, QuestionBody, SessionThread } from "../cockpit/Thread";
import { Diff } from "../Diff";
import { AlertIcon, ChevronIcon, MessageIcon, ExternalIcon } from "../Icons";
import { AgentIcon } from "../Agents";

type Props = {
  item: Item;
  section: Section;
  position: string;
  onPrev?: () => void;
  wide: boolean;
  onWide: () => void;
  onNext?: () => void;
  onChat: (item: Item) => void;
  onReviewed: (key: string) => void;
  onChange: () => void;
};

type Run = (work: Promise<unknown>) => void;

const SETTLE_MS = 600;
const STEPS_SHOWN = 4;

/** False for a moment after `key` changes, so a click meant for one request can't land on the next. */
function useSettled(key: string) {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), SETTLE_MS);
    return () => clearTimeout(t);
  }, [key]);
  return settled === key;
}

function useSaid(item: Item) {
  const [reply, setReply] = useState("");
  const outside = item.source.kind === "task" ? null : item.session;
  useEffect(() => {
    if (!outside) return;
    let live = true;
    readLastReply(outside).then((text) => { if (live) setReply(text); }).catch(() => {});
    return () => { live = false; };
  }, [outside, item.since]);
  return item.source.kind === "task" ? lastReply(item.source.task) : reply;
}

function Foot({ note, children }: { note: string; children: ReactNode }) {
  return (
    <footer className="wl-foot">
      <div className="wl-actions">{children}</div>
      <p>{note}</p>
    </footer>
  );
}

function AskView({ ask, agent, busy, run, openChat, children }: { ask: Ask; agent: string; busy: boolean; run: Run; openChat: ReactNode; children: ReactNode }) {
  const [picks, setPicks] = useState(() => ask.questions.map(noPick));
  const settled = useSettled(ask.id);
  const asking = ask.questions.length > 0;
  const answered = picks.every((p) => answerOf(p) !== "");
  const off = busy || !settled || (ask.expires !== null && ask.expires <= Date.now());
  const answers = () => Object.fromEntries(ask.questions.map((q, i) => [q.question, answerOf(picks[i])]));
  const note = asking
    ? `${agent} continues with your answer.`
    : isCommand(ask.tool) ? "Runs this exact command one time." : "Allows this one action.";
  return (
    <>
      <div className="wl-panel-ask">
        {asking
          ? ask.questions.map((q, i) => <QuestionBody key={q.question} q={q} value={picks[i]} onChange={(p) => setPicks((all) => all.map((x, n) => (n === i ? p : x)))} />)
          : (
            <>
              <h3>{agent} {wants(ask).toLowerCase()}</h3>
              <pre className="wl-code">{ask.detail}</pre>
              {ask.full && <details className="wl-full"><summary>Full request</summary><pre className="wl-code">{ask.full}</pre></details>}
            </>
          )}
        {ask.destructive && <p className="wl-danger"><AlertIcon size={14} />{ask.outside ? "Deletes outside this project folder" : "Can delete or overwrite files"}</p>}
        {ask.more > 0 && <p className="wl-dim">{ask.more} more request{ask.more === 1 ? "" : "s"} after this one.</p>}
        {children}
      </div>
      <Foot note={ask.expires === null ? note : `${note} Left unanswered, it moves back to Claude Code.`}>
        <button type="button" className="sh-btn sh-pri" disabled={off || !answered} onClick={() => run(ask.allow(asking ? answers() : undefined))}>{asking ? "Send answer" : "Allow once"}</button>
        <button type="button" className="sh-btn" disabled={off} onClick={() => run(ask.deny())}>{asking ? "Skip" : "Deny"}</button>
        {openChat}
      </Foot>
    </>
  );
}

function ChangedFiles({ item }: { item: Item }) {
  const task = item.source.kind === "task" ? item.source.task : null;
  const { changes, error, files } = useChanges(task, item.session ? { id: item.session } : null);
  const [open, setOpen] = useState<number | null>(0);
  if (error) return <p className="wl-dim">{error}</p>;
  if (!changes) return <p className="wl-dim">Reading changes…</p>;
  if (files.length === 0 && changes.untracked.length === 0) return <p className="wl-dim">No files changed.</p>;
  return (
    <ul className="wl-files">
      {files.map((f, i) => (
        <li key={f.file}>
          <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
            <span className="wl-file">{f.file}</span>
            <span className="ck-plus">+{f.add}</span>
            <span className="ck-minus">−{f.del}</span>
          </button>
          {open === i && <div className="ck-diff ck-wrap wl-diff"><Diff patch={f.body} /></div>}
        </li>
      ))}
      {changes.untracked.map((f) => <li key={f} className="wl-new"><span className="wl-file">{f}</span><span className="ck-plus">new</span></li>)}
    </ul>
  );
}

function CopyActions({ task, busy, run, openChat }: { task: AgentTask; busy: boolean; run: Run; openChat: ReactNode }) {
  const [confirming, setConfirming] = useState(false);
  const settled = useSettled(task.id);
  const copy = task.worktree!;
  if (confirming) {
    return (
      <Foot note={`Deletes the copy and its branch ${copy.branch}. This cannot be undone.`}>
        <button type="button" className="sh-btn wl-delete" disabled={busy} onClick={() => run(taskWorktreeDiscard(task.id))}>Delete the copy</button>
        <button type="button" className="sh-btn" onClick={() => setConfirming(false)}>Keep it</button>
      </Foot>
    );
  }
  return (
    <Foot note={`Accept merges this copy into ${copy.base_branch} and removes the copy.`}>
      <button type="button" className="sh-btn sh-pri" disabled={busy || !settled} onClick={() => run(taskWorktreeAccept(task.id))}>Accept and merge</button>
      {openChat}
      <button type="button" className="sh-btn" disabled={busy} onClick={() => setConfirming(true)}>Discard</button>
    </Foot>
  );
}

function Steps({ task }: { task: AgentTask }) {
  const steps = task.items.filter((i) => i.kind === "tool").slice(-STEPS_SHOWN).map((i) => toolLine(i.text));
  if (steps.length === 0) return null;
  return (
    <section className="wl-steps">
      <h3>Latest steps</h3>
      <ol>
        {steps.map((s, i) => <li key={i}>{s.verb && <b>{s.verb} </b>}<span className={s.mono ? "sh-mono" : ""}>{s.detail}</span></li>)}
      </ol>
    </section>
  );
}

export function DecisionPanel({ item, section, position, onPrev, onNext, wide, onWide, onChat, onReviewed, onChange }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const said = useSaid(item);
  const agent = providerName(item.provider);
  const { source } = item;
  const ask = askOf(source);
  const task = source.kind === "task" ? source.task : null;
  const reviewing = section === "review";
  const thread = !task && !reviewing && !ask ? item.session : null;

  const run: Run = (work) => {
    setBusy(true);
    setError("");
    work.then(onChange).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const chatButton = (primary: boolean) => (
    <button type="button" className={`sh-btn ${primary ? "sh-pri" : ""}`} onClick={() => onChat(item)}><MessageIcon size={14} />Open chat</button>
  );
  const steps = task && <Steps task={task} />;
  const markReviewed = () => {
    if (task) onReviewed(reviewKey(task));
    if (item.session) run(markSessionChecked(item.session));
  };

  return (
    <aside className="wl-panel" aria-label={`Selected: ${item.title}`}>
      <div className="wl-panel-bar">
        <b>{section === "need" ? "Request" : section === "review" ? "Review" : "Chat"}</b>
        <span>{position}</span>
        <button type="button" className="ide-tool wl-prev" aria-label="Previous item" title="Previous item" disabled={!onPrev} onClick={onPrev}><ChevronIcon size={13} /></button>
        <button type="button" className="ide-tool wl-next" aria-label="Next item" title="Next item" disabled={!onNext} onClick={onNext}><ChevronIcon size={13} /></button>
        <button type="button" className="ide-tool" aria-pressed={wide} aria-label={wide ? "Make this panel narrower" : "Expand this panel"} title={wide ? "Narrower" : "Expand"} onClick={onWide}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={wide ? "M10 4v6H4M14 20v-6h6M10 10L4 4M14 14l6 6" : "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"} /></svg>
        </button>
      </div>
      <header className="wl-panel-head">
        <h2>{item.title}</h2>
        <p>{item.project}, <AgentIcon provider={item.provider} size={12} /> {agent}{item.cost !== null && `, ${money(item.cost)} so far`}</p>
      </header>
      <div className="wl-panel-body">
        {source.kind === "session" && source.session.message && <p className="wl-wait">{source.session.message}</p>}
        {task?.error && <p className="sh-error">{task.error}</p>}
        {!thread && said && <div className="wl-said"><Prose text={said} /></div>}
        {reviewing && <ChangedFiles item={item} />}
        {!reviewing && !ask && steps}
        {item.big && <p className="wl-dim">This chat is nearly full, so every turn costs more. A new chat costs less.</p>}
      </div>
      {thread && <div className="wl-thread"><SessionThread key={thread} id={thread} provider={item.provider} running={section !== "earlier"} /></div>}
      {error && <p className="sh-error wl-panel-error" role="alert">{error}</p>}
      {ask ? (
        <AskView key={ask.id} ask={ask} agent={agent} busy={busy} run={run} openChat={chatButton(false)}>{steps}</AskView>
      ) : reviewing && task?.worktree ? (
        <CopyActions task={task} busy={busy} run={run} openChat={chatButton(false)} />
      ) : reviewing ? (
        <Foot note="Mark reviewed moves it to Earlier today.">
          {chatButton(true)}
          <button type="button" className="sh-btn" disabled={busy} onClick={markReviewed}>Mark reviewed</button>
        </Foot>
      ) : section === "need" && source.kind === "session" ? (
        <Foot note={`This chat runs outside Jharoka, so ${agent} takes the answer in its own window.`}>
          <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => run(focusSession(source.session.id))}><ExternalIcon />Go to its window</button>
          {chatButton(false)}
        </Foot>
      ) : (
        <Foot note={section === "work" ? `${agent} is working. You can send it another message in the chat.` : "Open the chat to read it or carry on."}>{chatButton(true)}</Foot>
      )}
    </aside>
  );
}
