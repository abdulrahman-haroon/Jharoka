import { useEffect, useState } from "react";
import { MessageIcon } from "../Icons";
import type { AgentTask } from "../../api";
import { lastReply } from "../../features/workspace";
import { money, since } from "../../format";
import { taskTitle } from "../../features/projects";

type Props = {
  task: AgentTask;
  index: number;
  total: number;
  busy: boolean;
  note: string;
  onOpen: () => void;
  onAsk: () => void;
  onReviewed: () => void;
  onNext: () => void;
  onClose: () => void;
  onAccept: () => void;
  onDiscard: () => void;
};

const SUMMARY_CHARS = 900;
const FILES_SHOWN = 8;

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
const tail = (path: string) => path.split(/[\\/]/).filter(Boolean).slice(-2).join("/");

export function ReviewPanel({ task, index, total, busy, note, onOpen, onAsk, onReviewed, onNext, onClose, onAccept, onDiscard }: Props) {
  const copy = task.worktree;
  const [confirming, setConfirming] = useState(false);

  useEffect(() => setConfirming(false), [task.id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || busy) return;
      const k = e.key.toLowerCase();
      if (k === "m") onReviewed();
      else if (k === "n") onNext();
      else if (k === "o") onOpen();
      else if (k === "c") onAsk();
      else if (k === "a" && copy) onAccept();
      else if (k === "d" && copy) setConfirming(true);
      else if (k === "escape") (confirming ? setConfirming(false) : onClose());
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onReviewed, onNext, onOpen, onAsk, onClose, onAccept, copy, confirming, busy]);

  const reply = lastReply(task);
  const summary = reply.length > SUMMARY_CHARS ? `${reply.slice(0, SUMMARY_CHARS)}…` : reply;
  const files = task.files.slice(0, FILES_SHOWN);
  const more = task.files.length - files.length;

  return (
    <section className="orbit-review" aria-label={`Review ${taskTitle(task)}`}>
      <header className="orbit-review-head">
        <span className="sh-dot sh-done" aria-hidden="true" />
        <strong className="orbit-clip">{taskTitle(task)}</strong>
        <span className="sh-s sh-t3">{task.project}</span>
        {copy && <span className="orbit-review-tag" title={`Branch ${copy.branch}`}>Isolated copy</span>}
        <span className="sh-grow" />
        <span className="sh-s sh-t3">{index + 1} of {total}</span>
        <button type="button" className="sh-btn sh-ghost" onClick={onClose} aria-label="Close the review">Close</button>
      </header>
      <div className="orbit-review-meta sh-s sh-t3">
        <span>Finished {since(task.started)} after it started</span>
        {task.cost_usd != null && <span>{money(task.cost_usd)}</span>}
        {task.context_pct != null && <span>{task.context_pct}% of context</span>}
        <span>{task.files.length === 0 ? "no files changed" : `${task.files.length} file${task.files.length === 1 ? "" : "s"} changed`}</span>
      </div>
      <div className="orbit-review-body">
        <div className="orbit-review-sum">
          <h3 className="sh-cap">Claude's summary, in its own words</h3>
          <p>{summary || "No message to show."}</p>
        </div>
        <div className="orbit-review-files">
          <h3 className="sh-cap">Files changed</h3>
          {files.length === 0 && <p className="sh-s sh-t3">None.</p>}
          <ul>
            {files.map((f) => <li key={f} className="sh-mono" title={f}>{tail(f)}</li>)}
          </ul>
          {more > 0 && <p className="sh-s sh-t3">and {more} more</p>}
        </div>
      </div>
      {copy && (
        <p className="orbit-review-explain sh-s sh-t3">
          {confirming
            ? `Discard deletes the copy and its branch ${copy.branch}. Nothing in ${copy.base_branch} changes. This cannot be undone.`
            : `Accept saves the copy's changes on its branch, merges it into ${copy.base_branch} and deletes the copy. Both end this chat.`}
        </p>
      )}
      {note && <p className="orbit-review-note sh-s" role="status">{note}</p>}
      <footer className="orbit-review-actions">
        {copy && !confirming && <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={onAccept}>Accept and merge <kbd>A</kbd></button>}
        {copy && confirming && <button type="button" className="sh-btn orbit-review-danger" disabled={busy} onClick={() => { setConfirming(false); onDiscard(); }}>Delete the copy</button>}
        {copy && confirming && <button type="button" className="sh-btn" onClick={() => setConfirming(false)}>Keep it</button>}
        {!confirming && <button type="button" className={`sh-btn ${copy ? "" : "sh-pri"}`} onClick={onOpen}><MessageIcon size={14} />Open chat <kbd>O</kbd></button>}
        {!confirming && <button type="button" className="sh-btn" onClick={onAsk}>Ask for a change <kbd>C</kbd></button>}
        <span className="sh-grow" />
        {copy && !confirming && <button type="button" className="sh-btn" disabled={busy} onClick={() => setConfirming(true)}>Discard <kbd>D</kbd></button>}
        {!confirming && <button type="button" className="sh-btn" onClick={onReviewed}>Mark reviewed <kbd>M</kbd></button>}
        {!confirming && <button type="button" className="sh-btn" onClick={onNext} disabled={total < 2}>Next <kbd>N</kbd></button>}
      </footer>
    </section>
  );
}
