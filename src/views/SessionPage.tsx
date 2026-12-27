import { AgentIcon } from "../components/Agents";
import { useCallback, useEffect, useRef, useState } from "react";
import { continueSession, focusSession, forkSession, handoff, openSession, sessionHistory, type Dashboard, type SessionRow, type StartAgent } from "../api";
import { ProviderTag } from "../components/Agents";
import { EditPanel, FilesPanel, HistoryPanel } from "../components/SessionPanels";
import { StatusBadge } from "../components/StatusBadge";
import { InfoTip } from "../components/InfoTip";
import { LimitNotice } from "../components/LimitNotice";
import { EditIcon, EditorIcon } from "../components/Icons";
import { credits, creditsHint, creditValue, duration, money, tokens } from "../format";

type Tab = "history" | "summary" | "files";
const AGENTS: [StartAgent, string][] = [["claude", "Claude Code"], ["codex", "Codex"], ["copilot", "Copilot CLI"]];
const WHEN = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const LONG_SESSION = 150;

type Notice = { ok: boolean; text: string } | null;

export function SessionPage({ id, data, onBack }: { id: string; data: Dashboard | null; onBack: () => void }) {
  const [row, setRow] = useState<SessionRow | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("history");
  const [summary, setSummary] = useState<string | null>(null);
  const [next, setNext] = useState("");
  const [agent, setAgent] = useState<StartAgent>("claude");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [freshOpen, setFreshOpen] = useState(false); // always starts collapsed
  useEffect(() => { setFreshOpen(false); setEditing(false); }, [id]);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const reviewRequested = useRef(false);

  const load = useCallback(() => sessionHistory().then((rows) => setRow(rows.find((r) => r.id === id) ?? null)).catch((e) => setNotice({ ok: false, text: String(e) })), [id]);
  useEffect(() => { load(); }, [load]);
  const writeSummary = useCallback(() => handoff(id).then(setSummary).catch((e) => setNotice({ ok: false, text: String(e) })), [id]);
  useEffect(() => { writeSummary(); }, [writeSummary]);
  useEffect(() => { if (row && (row.provider === "claude" || row.provider === "codex" || row.provider === "copilot")) setAgent(row.provider); }, [row?.provider]);
  useEffect(() => {
    if (tab === "summary" && reviewRequested.current && summaryRef.current) {
      summaryRef.current.focus();
      reviewRequested.current = false;
    }
  }, [tab, summary]);

  const reviewSummary = () => {
    if (tab === "summary" && summaryRef.current) {
      summaryRef.current.focus();
    } else {
      reviewRequested.current = true;
      setTab("summary");
    }
  };

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
      setNotice({ ok: true, text: done });
    } catch (e) {
      setNotice({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  if (row === undefined) return <div className="loading"><span className="loading-bar" /></div>;
  if (row === null) {
    return (
      <div className="session-page">
        <button type="button" className="back-link" onClick={onBack}>← Back</button>
        <div className="empty"><h3>This session is no longer in the logs</h3><p className="muted">The agent deleted its log, and no saved copy exists.</p></div>
      </div>
    );
  }

  const live = data?.sessions.find((s) => s.id === id);
  const claude = row.provider === "claude";
  const vscode = row.entrypoint.includes("vscode");
  const resumeLabel = row.entrypoint === "visual-studio" ? "Open in Visual Studio" : vscode || !claude ? "Open in VS Code" : "Resume in terminal";
  const summaryReady = (summary ?? "").trim().length >= 20;

  return (
    <div className="session-page">
      <button type="button" className="back-link" onClick={onBack}>← Back</button>
      <header className="card sp-head">
        <div className="sp-top">
          <div className="sp-title">
            <p className="sp-tags">
              <ProviderTag provider={row.provider} />
              <span className="gh-owner">{row.project}</span>
              {live && <StatusBadge state={live.state} />}
            </p>
            <h2>{row.title}<button type="button" className="sp-edit" aria-label="Rename and add notes" aria-expanded={editing} title="Rename, tag and add notes" onClick={() => setEditing(!editing)}><EditIcon size={15} /></button></h2>
            {!editing && (row.marks.note || row.marks.tags.length > 0) && (
              <p className="sp-note">
                {row.marks.tags.map((t) => <span key={t} className="tag">{t}</span>)}
                {row.marks.note && <span>{row.marks.note}</span>}
              </p>
            )}
          </div>
          <div className="sp-actions">
            <button type="button" className="primary" disabled={busy || row.saved} onClick={() => act(() => (claude ? openSession(id) : focusSession(id)), "Opened.")}><EditorIcon name={resumeLabel.replace(/^(Open|Resume) in /, "")} />{resumeLabel}</button>
            {claude && <button type="button" className="ghost" disabled={busy || row.saved} onClick={() => act(() => forkSession(id), "A terminal opened with a branch of this session.")}>Branch in terminal</button>}
          </div>
        </div>
        {editing && (
          <div className="sp-editing">
            <p className="muted">Your own name, tags and notes for this session. They stay on this computer and are included when you hand the session to another agent.</p>
            <EditPanel s={row} onSaved={() => { load(); writeSummary(); setEditing(false); }} />
          </div>
        )}
        <dl className="sp-stats">
          <div><dt>Last active</dt><dd>{WHEN.format(new Date(row.last_active))}</dd></div>
          <div><dt>Active time</dt><dd>{duration(row.active_secs * 1000)}</dd></div>
          {row.model && <div><dt>Model</dt><dd>{row.model.replace(/^claude-/, "")}</dd></div>}
          <div><dt>Requests</dt><dd>{row.requests}</dd></div>
          {live?.context_pct != null && (
            <div title="How much of the model's context window this session fills. The window size is an estimate (200k, or 1M once a session is larger).">
              <dt>Context</dt>
              <dd className={live.context_pct >= 90 ? "ctx-high" : live.context_pct >= 70 ? "ctx-mid" : ""}>~{live.context_pct}%</dd>
            </div>
          )}
          <div><dt>Tokens</dt><dd>{tokens(row.tokens)}</dd></div>
          <div title={row.provider === "copilot" ? creditsHint(row.ai_credits) : undefined}>
            <dt>{row.provider === "copilot" ? "Credits" : "Cost"}</dt>
            <dd>{row.provider === "copilot" ? credits(row.ai_credits) : money(row.cost)}{row.provider === "copilot" && row.ai_credits && <small> ≈ {creditValue(row.ai_credits)}{row.ai_credits.partial ? " · partial" : ""}</small>}</dd>
          </div>
        </dl>
        {live?.context_pct != null && live.context_pct >= 70 && <p className="sp-ctx-tip">The context is {live.context_pct}% full, so answers get slower and the agent forgets earlier details. Starting fresh from a summary (below) keeps the goal and drops the weight.</p>}
        <p className="sp-action-note">
          {row.saved ? (claude ? "Resume and branch are unavailable for saved-only sessions." : "Opening is unavailable for saved-only sessions.") : claude ? "Resume keeps the same conversation. Branch creates a copy with its full history." : `Opens the project in ${row.entrypoint === "visual-studio" ? "Visual Studio" : "VS Code"}.`}
          {row.provider === "copilot" && " Credit value is a USD equivalent, not necessarily an extra charge. 1 credit = $0.01."}
        </p>
      </header>

      {live && <LimitNotice s={live} />}

      {notice && <p className={notice.ok ? "callout" : "callout callout-error"} role={notice.ok ? "status" : "alert"}>{notice.text}</p>}

      <section className="sp-continue">
        <details className="sp-fresh" open={freshOpen} onToggle={(e) => setFreshOpen(e.currentTarget.open)}>
          <summary>
            <span className="sp-fresh-heading">
              <strong>Start fresh from a summary</strong>
              <span>Start a new session with a smaller context, or switch agents.</span>
            </span>
            {row.requests >= LONG_SESSION && <span className="sp-recommended">Suggested for long sessions</span>}
          </summary>
          <div className="sp-fresh-content">
            {row.requests >= LONG_SESSION && <p className="sp-fresh-note">This session has {row.requests} requests. Starting from a summary can reduce the context carried forward.</p>}
            <span className="sp-field-label">Agent for the new session</span>
            <div className="agent-cards" role="radiogroup" aria-label="Agent for the new session">
              {AGENTS.map(([a, name]) => (
                <label key={a} className={`agent-card ${agent === a ? "agent-card-on" : ""}`}>
                  <input type="radio" name="sp-agent" className="sr-only" checked={agent === a} onChange={() => setAgent(a)} />
                  <span className="agent-card-name agent-label"><AgentIcon provider={a} />{name}</span>
                </label>
              ))}
            </div>
            <textarea className="sp-next" rows={2} maxLength={2000} value={next} onChange={(e) => setNext(e.target.value)} placeholder="What should the new session do next? (optional)" aria-label="What the new session should do next" />
            <div className="composer-buttons">
              <button type="button" className="primary" disabled={busy || !summaryReady} onClick={() => act(() => continueSession(id, agent, summary ?? "", next).then((r) => { setFreshOpen(false); return r; }), "A terminal opened with the new session. It reads the summary first.")}>Start new session</button>
              <button type="button" className="link-btn" onClick={reviewSummary}>Review or edit the summary</button>
            </div>
          </div>
        </details>
      </section>

      <div className="tabs" role="tablist" aria-label="Session sections">
        {([["history", "Conversation"], ["summary", "Summary"], ...(claude && !row.saved ? [["files", "Files changed"]] : [])] as [Tab, string][]).map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`tab ${tab === t ? "tab-on" : ""}`} onClick={() => setTab(t)}>{label}</button>
        ))}
        <InfoTip label="What these tabs show" align="right">
          <strong>Conversation</strong> is the full chat, searchable.<br />
          <strong>Summary</strong> is a short brief of the session. A new session starts from it, and you can edit it first.<br />
          {claude && !row.saved && <><strong>Files changed</strong> lists files the agent edited.<br /></>}
          Use the pencil by the title to rename the session or add tags and notes.
        </InfoTip>
      </div>

      <section className="card">
        {tab === "history" && <HistoryPanel id={id} />}
        {tab === "summary" && (
          <>
            <p className="muted">A compact brief of this session: the goal, what was asked recently, how it ended, and your notes. It is what a fresh session starts from. Check it for passwords or keys and edit it freely.</p>
            {summary === null ? <p className="muted">Writing the summary…</p> : (
              <>
                <textarea ref={summaryRef} className="sp-summary" rows={14} value={summary} onChange={(e) => setSummary(e.target.value)} aria-label="Summary" />
                <div className="confirm-actions">
                  <span className="muted">{summary.length.toLocaleString()} characters · about {Math.round(summary.length / 4).toLocaleString()} tokens</span>
                  <button type="button" className="ghost" onClick={() => writeSummary()}>Write it again</button>
                  <button type="button" className="primary" onClick={() => navigator.clipboard.writeText(summary).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>{copied ? "Copied" : "Copy"}</button>
                </div>
              </>
            )}
          </>
        )}
        {tab === "files" && <FilesPanel id={id} />}
      </section>
    </div>
  );
}
