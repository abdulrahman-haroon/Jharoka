import { useCallback, useEffect, useMemo, useState } from "react";
import { focusSession, lastReply, markSessionChecked, openSession, sessionDiff, type Changes, type Dashboard, type Session } from "../api";
import { since } from "../format";
import { CheckIcon } from "../components/Icons";
import { LimitNotice } from "../components/LimitNotice";
import { ProviderTag } from "../components/Agents";

const RANK = { needs_you: 0, working: 1, done: 2, idle: 3 } as const;

function Diff({ patch }: { patch: string }) {
  return (
    <pre className="diff" aria-label="Changes">
      {patch.split("\n").map((line, i) => <span key={i} className={line.startsWith("+") && !line.startsWith("+++") ? "d-add" : line.startsWith("-") && !line.startsWith("---") ? "d-del" : line.startsWith("@@") || line.startsWith("diff ") ? "d-hunk" : ""}>{line + "\n"}</span>)}
    </pre>
  );
}

/** Finished work waiting for a look, one at a time: what the agent said, what it changed, then done. */
export function ReviewView({ data, onReload }: { data: Dashboard; onReload: () => void }) {
  const unchecked = useMemo(() => new Set(data.unchecked), [data.unchecked]);
  const queue = useMemo(
    () => data.sessions.filter((s) => s.state === "needs_you" || unchecked.has(s.id)).sort((a, b) => RANK[a.state] - RANK[b.state] || b.last_active.localeCompare(a.last_active)),
    [data.sessions, unchecked],
  );
  const [current, setCurrent] = useState<string | null>(null);
  const s: Session | undefined = queue.find((x) => x.id === current) ?? queue[0];
  const [reply, setReply] = useState<string | null>(null);
  const [changes, setChanges] = useState<Changes | null>(null);
  const [problem, setProblem] = useState("");
  const [showDiff, setShowDiff] = useState(false);

  useEffect(() => {
    setReply(null); setChanges(null); setProblem(""); setShowDiff(false);
    if (!s) return;
    let live = true;
    lastReply(s.id).then((t) => live && setReply(t)).catch(() => live && setReply(""));
    sessionDiff(s.id).then((c) => live && setChanges(c)).catch((e) => live && setProblem(String(e)));
    return () => { live = false; };
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = useCallback((by: number) => {
    if (!queue.length || !s) return;
    const i = queue.findIndex((x) => x.id === s.id);
    setCurrent(queue[(i + by + queue.length) % queue.length].id);
  }, [queue, s]);
  const done = useCallback(() => {
    if (!s) return;
    const next = queue.find((x) => x.id !== s.id);
    markSessionChecked(s.id).then(onReload).catch(() => {});
    setCurrent(next?.id ?? null);
  }, [s, queue, onReload]);
  const open = useCallback(() => { if (s) (s.provider === "claude" ? openSession(s.id) : focusSession(s.id)).then(onReload).catch((e) => setProblem(String(e))); }, [s, onReload]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "j") step(1);
      else if (k === "k") step(-1);
      else if (k === "c") done();
      else if (k === "o") open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, done, open]);

  if (!s) {
    return (
      <section className="card review-empty">
        <span className="review-empty-mark"><CheckIcon size={22} /></span>
        <h2>You're all caught up</h2>
        <p className="muted">Finished sessions and ones that need you show up here. Nothing is waiting.</p>
      </section>
    );
  }
  return (
    <div className="review">
      <aside className="review-queue" aria-label="Sessions to review">
        <p className="review-count">{queue.length} to review <span className="muted">J / K to move</span></p>
        <ul>
          {queue.map((x) => (
            <li key={x.id}>
              <button type="button" className={`review-item ${x.id === s.id ? "review-on" : ""}`} aria-current={x.id === s.id} onClick={() => setCurrent(x.id)}>
                <span className={`wv-state wv-state-${x.state}`} aria-hidden="true" />
                <span className="review-item-text"><strong>{x.title}</strong><small>{x.project} · {x.state === "needs_you" ? "needs you" : `done ${since(x.last_active)} ago`}</small></span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="card review-main">
        <header className="review-head">
          <div className="review-title">
            <p className="sp-tags"><ProviderTag provider={s.provider} /><span className="gh-owner">{s.project}</span><span className="muted">{s.state === "needs_you" ? "needs you" : `finished ${since(s.last_active)} ago`}</span></p>
            <h2>{s.title}</h2>
          </div>
          <div className="sp-actions">
            <button type="button" className="primary" onClick={done}>Mark checked <kbd>C</kbd></button>
            <button type="button" className="ghost" onClick={open}>Open <kbd>O</kbd></button>
          </div>
        </header>
        <LimitNotice s={s} onDone={onReload} />
        {s.state === "needs_you" && s.message && !s.limit && <p className="session-message">{s.message}</p>}
        {problem && <p className="muted" role="status">{problem}</p>}

        <h3 className="review-h">What the agent last said</h3>
        {reply === null ? <p className="muted">Reading…</p> : reply ? <div className="review-reply">{reply}</div> : <p className="muted">No reply from the agent yet.</p>}

        <h3 className="review-h">What changed in the project</h3>
        {changes === null ? <p className="muted">{problem ? "" : "Looking…"}</p> : !changes.stat.trim() && changes.untracked.length === 0 ? <p className="muted">Nothing changed since the last commit.</p> : (
          <>
            {changes.stat.trim() && <pre className="review-stat">{changes.stat}</pre>}
            {changes.untracked.length > 0 && <p className="muted">New, not committed: {changes.untracked.join(", ")}</p>}
            {changes.patch && (
              <>
                <button type="button" className="link-btn" aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}>{showDiff ? "Hide the changes" : "Show the changes line by line"}</button>
                {showDiff && <><Diff patch={changes.patch} />{changes.truncated && <p className="muted">Only the first part is shown. Open the project to see the rest.</p>}</>}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
