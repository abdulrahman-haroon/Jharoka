import { useState } from "react";
import { openDashboard, taskDecide, type Dashboard } from "../api";
import { AlertIcon } from "./Icons";

export function TaskAskCard({ a }: { a: Dashboard["asks"][number] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asking = a.kind === "question";
  const decide = (allow: boolean) => {
    setBusy(true);
    setError("");
    taskDecide(a.task, a.request_id, allow).catch((e) => { setError(String(e)); setBusy(false); });
  };
  return (
    <article className="approval approval-compact" aria-label={asking ? "Claude has a question" : `Approval needed: ${a.tool}`}>
      <header className="approval-head">
        <span className="badge badge-needs_you"><AlertIcon /> {asking ? "Question" : "Approval needed"}</span>
        {a.outside && <span className="session-time">deletes outside the project</span>}
      </header>
      <p className="approval-who"><strong>{a.project}</strong> <span className="muted">· {a.summary}</span></p>
      <pre className="approval-summary">{a.detail}</pre>
      <div className="approval-actions">
        {asking ? <button className="primary" onClick={() => openDashboard()}>Answer in Jharoka</button> : <>
          <button className="danger" disabled={busy} onClick={() => decide(false)}>Deny</button>
          <button className="primary" disabled={busy} onClick={() => decide(true)}>Allow once</button>
        </>}
      </div>
      {error && <p className="reply-error" role="alert">{error}</p>}
    </article>
  );
}
