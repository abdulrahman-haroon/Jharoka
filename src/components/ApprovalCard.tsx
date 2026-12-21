import { useEffect, useState } from "react";
import { decidePermission, type Approval, type Question } from "../api";
import { answerOf, noPick, QuestionBody, type Pick } from "./cockpit/Thread";
import { AlertIcon } from "./Icons";

/** The questions inside an AskUserQuestion request, texts untouched (they key the answers). */
function questionsOf(a: Approval): Question[] {
  if (a.tool_name !== "AskUserQuestion") return [];
  try {
    return JSON.parse(a.detail).questions.map((q: Question & { multiSelect?: boolean }) => ({ ...q, multi_select: q.multiSelect === true, options: q.options ?? [] }));
  } catch {
    return [];
  }
}

/** A permission prompt held open by the hook. Shows the full tool input; nothing is pre-selected.
 *  Compact (floating widget): same request and buttons, no deny reason. */
export function ApprovalCard({ a, compact = false }: { a: Approval; compact?: boolean }) {
  const [now, setNow] = useState(Date.now());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const left = Math.max(0, Math.round((new Date(a.expires_at).getTime() - now) / 1000));
  const questions = questionsOf(a);
  const asking = questions.length > 0;
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(noPick));
  const ready = picks.every((p) => answerOf(p) !== "");
  const decide = async (allow: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const answers = allow && asking ? Object.fromEntries(questions.map((q, i) => [q.question, answerOf(picks[i])])) : undefined;
      await decidePermission(a.request_id, allow, asking && !allow ? "The user chose not to answer." : reason, answers);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <article className={`approval ${compact ? "approval-compact" : ""}`} aria-label={asking ? "Claude has a question" : `Approval needed: ${a.tool_name}`}>
      <header className="approval-head">
        <span className="badge badge-needs_you"><AlertIcon /> {asking ? "Question" : "Approval needed"}</span>
        <span className="session-time">{left > 0 ? (compact ? `${left}s` : `falls back to Claude Code in ${left}s`) : "answer it in Claude Code"}</span>
      </header>
      <p className="approval-who">
        <strong>{a.session_title}</strong> <span className="muted">· {a.project}</span>
      </p>
      {asking ? (
        <div className="approval-questions">
          {questions.map((q, i) => <QuestionBody key={i} q={q} value={picks[i]} onChange={(p) => setPicks((all) => all.map((x, n) => (n === i ? p : x)))} />)}
        </div>
      ) : (<>
        <p className="approval-what">
          Claude wants to use <code className="tool">{a.tool_name}</code>
        </p>
        {a.summary && <pre className="approval-summary">{a.summary}</pre>}
        <details className="approval-detail" open={!a.summary}>
          <summary>Full request</summary>
          <pre>{a.detail}</pre>
        </details>
      </>)}
      <div className="approval-actions">
        {!compact && !asking && <input
          className="text"
          placeholder="Reason for denying (optional, Claude sees it)"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy || left === 0}
        />}
        <button className="danger" disabled={busy || left === 0} onClick={() => decide(false)}>{asking ? "Skip" : "Deny"}</button>
        <button className="primary" disabled={busy || left === 0 || (asking && !ready)} onClick={() => decide(true)}>{asking ? "Send answer" : "Allow once"}</button>
      </div>
      {error && <p className="reply-error" role="alert">{error}</p>}
    </article>
  );
}
