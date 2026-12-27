import { useState } from "react";
import { LimitNotice } from "./LimitNotice";
import { cancelReply, dismissReply, focusSession, markSessionIdle, openSession, sendReply, setMute, stopSession, type PermissionMode, type Reply, type Session } from "../api";
import { credits, creditsHint, creditValue, money, since } from "../format";
import { StatusBadge } from "./StatusBadge";
import { BellOffIcon, CloseIcon, SpinIcon, EditorIcon, TerminalIcon } from "./Icons";
import { AgentChip, AgentList, ProviderTag } from "./Agents";

const MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "default", label: "Ask first", hint: "Uses your Claude Code permission rules; anything that would need approval is skipped." },
  { id: "acceptEdits", label: "Allow edits", hint: "Claude may edit files in this project without asking." },
  { id: "plan", label: "Plan only", hint: "Claude only reads and plans; it changes nothing." },
];

function timeLabel(s: Session, now: number) {
  if (s.state_since && s.state === "working") return `running ${since(s.state_since, now)}`;
  if (s.state_since && s.state === "needs_you") return `waiting ${since(s.state_since, now)}`;
  return `active ${since(s.last_active, now)} ago`;
}

function openLabel(s: Session) {
  if (s.entrypoint === "visual-studio") return "Open in Visual Studio";
  if (s.provider !== "claude") return "Open in VS Code"; // other agents: their project; Resume/Reply drive `claude` only
  if (s.entrypoint.includes("vscode")) return "Open in VS Code";
  return s.state === "working" || s.state === "needs_you" ? null : "Resume in terminal";
}

const MUTES: [string, string, string][] = [
  ["session:60", "This session, 1 hour", "Session 1h"],
  ["session:480", "This session, 8 hours", "Session 8h"],
  ["project:60", "This project, 1 hour", "Project 1h"],
  ["project:0", "This project, until unmuted", "Project, always"],
];

export function ClosedChip({ closed }: { closed: "closed" | "stopped" | "quiet" }) {
  if (closed === "quiet") {
    return <span className="closed-chip" title="Claude has written nothing for 15+ minutes and Jharoka can't see its program, so it is shown as idle. If it is really still running, it shows as working again as soon as it writes something.">Quiet for 15+ min</span>;
  }
  return closed === "stopped" ? (
    <span className="closed-chip" title="You stopped this session or marked it as not running, so it is shown as idle until it does something new.">Stopped by you</span>
  ) : (
    <span className="closed-chip" title="Its terminal window or the Claude Code program was closed, so it can't be working. Jharoka shows it as idle.">Terminal closed</span>
  );
}

export function MuteControl({ s, run, compact = false }: { s: Session; run: (f: () => Promise<unknown>) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const apply = (value: string) => {
    const [kind, minutes] = value.split(":");
    setOpen(false);
    run(() => setMute(`${kind}:${kind === "session" ? s.id : s.project}`, Number(minutes)));
  };
  const options = MUTES.filter(([v]) => s.project || v.startsWith("session"));
  if (s.muted) {
    const key = `${s.muted}:${s.muted === "session" ? s.id : s.project}`;
    return <button className={compact ? "w-chip" : "mute"} title={`Unmute this ${s.muted}`} onClick={() => run(() => setMute(key, null))}>Muted · undo</button>;
  }
  if (compact) {
    return open ? (
      <span className="w-chips" role="menu" aria-label="Mute notifications">
        {options.map(([v, , short]) => <button key={v} type="button" role="menuitem" className="w-chip" onClick={() => apply(v)}>{short}</button>)}
        <button type="button" className="w-btn" aria-label="Cancel" onClick={() => setOpen(false)}><CloseIcon size={12} /></button>
      </span>
    ) : (
      <button type="button" className="w-btn" aria-label="Mute notifications" title="Mute notifications for this session or project" onClick={() => setOpen(true)}>
        <BellOffIcon size={14} />
      </button>
    );
  }
  return (
    <select
      className="mute"
      value=""
      aria-label="Mute notifications"
      title="No notification, sound or phone alert, approval requests included"
      onChange={(e) => apply(e.target.value)}
    >
      <option value="" disabled>Mute</option>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
}

function ReplyPanel({ r, onAgain }: { r: Reply; onAgain: () => void }) {
  const running = r.status === "running";
  return (
    <div className={`reply reply-${r.status}`} aria-live="polite">
      <div className="reply-head">
        {running ? <><SpinIcon /> Claude is replying…</> : r.status === "done" ? "Reply finished" : r.status === "cancelled" ? "Stopped" : "Reply failed"}
        {r.activity.length > 0 && running && <span className="reply-activity">{r.activity.join(" · ")}</span>}
        {r.cost_usd !== null && <span className="reply-cost">{money(r.cost_usd)}</span>}
      </div>
      {r.text && <p className="reply-text">{r.text}</p>}
      {r.error && <p className="reply-error">{r.error}</p>}
      {r.denied.length > 0 && (
        <p className="reply-denied">
          Skipped because it needed approval: {[...new Set(r.denied)].join(", ")}. Open the session to approve, or reply with "Allow edits".
        </p>
      )}
      <div className="reply-actions">
        {running ? (
          <button className="ghost" onClick={() => cancelReply(r.session_id)}>Stop</button>
        ) : (
          <>
            <button className="ghost" onClick={() => dismissReply(r.session_id)}>Dismiss</button>
            <button className="ghost" onClick={onAgain}>Reply again</button>
          </>
        )}
      </div>
    </div>
  );
}

export function SessionCard({ s, reply, now, onOpen }: { s: Session; reply?: Reply; now: number; onOpen?: (id: string) => void }) {
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<PermissionMode>("default");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [idling, setIdling] = useState(false);

  const canReply = s.provider === "claude" && (s.state === "done" || s.state === "idle") && reply?.status !== "running";
  const open = openLabel(s);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!draft.trim()) return;
    if (await run(() => sendReply(s.id, draft, mode))) {
      setDraft("");
      setComposing(false);
    }
  };

  return (
    <article className={`live-row live-${s.state}`}>
      <div className="live-main">
        <div className="live-title">
          <StatusBadge state={s.state} />
          <h3 title={s.title}>{onOpen ? <button type="button" className="title-link" onClick={() => onOpen(s.id)} title="Open this session: history, summary and continue options">{s.title}</button> : s.title}</h3>
        </div>
        <p className="live-meta">
          <ProviderTag provider={s.provider} />
          <span>{s.project || "unknown project"}</span>
          {s.model && <span>{s.model.replace(/^claude-/, "")}</span>}
          {s.provider === "claude" && <span>{s.entrypoint.includes("vscode") ? "VS Code" : "terminal"}</span>}
          {s.closed ? <ClosedChip closed={s.closed} /> : <span>{timeLabel(s, now)}</span>}
          <AgentChip running={s.agents_running} total={s.agents_total} />
        </p>
        {s.state === "needs_you" && s.message && !s.limit && <p className="session-message">{s.message}</p>}
        <LimitNotice s={s} />
        {s.background.length > 0 && (
          <p className="live-meta"><span title={s.background.map((c) => c.label).join("\n")}><SpinIcon /> {s.background.length} background command{s.background.length === 1 ? "" : "s"} still running</span></p>
        )}
        <AgentList agents={s.agents} total={s.agents_total} now={now} />
      </div>

      <div className="live-side">
        <span className="live-cost">
          <strong title={s.provider === "copilot" ? creditsHint(s.ai_credits) : undefined}>{s.provider === "copilot" ? credits(s.ai_credits) : money(s.cost)}</strong>
          {s.provider === "copilot" && s.ai_credits && <span className="muted" title={creditsHint(s.ai_credits)}>{creditValue(s.ai_credits)} credit value{s.ai_credits.partial ? " · partial" : ""}</span>}
          <span className="muted">{s.requests} {s.requests === 1 ? "request" : "requests"}</span>
        </span>
        <span className="session-actions">
          {s.has_terminal && <button className="ghost" disabled={busy} onClick={() => run(() => focusSession(s.id))}><TerminalIcon />Show terminal</button>}
          {open && <button className="ghost" disabled={busy} onClick={() => run(() => (s.provider === "claude" ? openSession(s.id) : focusSession(s.id)))}><EditorIcon name={open.replace(/^(Open|Resume) in /, "")} />{open}</button>}
          {!s.can_stop && !s.closed && !idling && s.provider === "claude" && s.entrypoint === "cli" && (s.state === "working" || s.state === "needs_you") && (
            <button className="ghost" disabled={busy} title="Jharoka can't see this session's program, so it can't stop it. Click if you know it is not running." onClick={() => setIdling(true)}>Not running?</button>
          )}
          {s.can_stop && !stopping && <button className="ghost danger-ghost" title="End this Claude Code session. Click to see what that does." onClick={() => setStopping(true)}>Stop</button>}
          {canReply && !composing && <button className="primary" onClick={() => setComposing(true)}>Reply</button>}
          <MuteControl compact s={s} run={run} />
        </span>
      </div>

      {idling && (
        <div className="stop-panel live-wide" role="alertdialog" aria-label="Show this session as idle">
          <p><strong>Is “{s.title}” really not running?</strong></p>
          <ul>
            <li>This only changes what Jharoka shows: the session becomes idle. Nothing is closed or stopped.</li>
            <li>If it is actually still working, it goes back to “Working” the next time it writes something.</li>
          </ul>
          <div className="composer-buttons">
            <button type="button" className="primary" disabled={busy} onClick={async () => { if (await run(() => markSessionIdle(s.id))) setIdling(false); }}>Yes, show it as idle</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setIdling(false)}>Cancel</button>
          </div>
        </div>
      )}

      {stopping && (
        <div className="stop-panel live-wide" role="alertdialog" aria-label="Stop this session">
          <p><strong>Stop “{s.title}”?</strong></p>
          <ul>
            <li>Ends the Claude Code program running in its terminal, and any command it is in the middle of.</li>
            <li>Files it already wrote stay exactly as they are. Whatever it was about to do is not done.</li>
            <li>You can continue the conversation later with “Resume in terminal”.</li>
          </ul>
          <div className="composer-buttons">
            <button type="button" className="danger" disabled={busy} onClick={async () => { if (await run(() => stopSession(s.id))) setStopping(false); }}>Stop session</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setStopping(false)}>Keep it running</button>
          </div>
        </div>
      )}

      {composing && canReply && (
        <div className="composer live-wide">
          <textarea
            autoFocus
            rows={3}
            value={draft}
            placeholder={`Continue "${s.title}"…   Enter to send · Shift+Enter for a new line`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
              if (e.key === "Escape") setComposing(false);
            }}
          />
          <div className="composer-bar">
            <div className="filters" role="radiogroup" aria-label="Permissions for this reply">
              {MODES.map((m) => (
                <button key={m.id} role="radio" aria-checked={mode === m.id} title={m.hint} className={`seg ${mode === m.id ? "seg-on" : ""}`} onClick={() => setMode(m.id)}>
                  {m.label}
                </button>
              ))}
            </div>
            <span className="composer-buttons">
              <button className="ghost" onClick={() => setComposing(false)}>Cancel</button>
              <button className="primary" disabled={busy || !draft.trim()} onClick={send}>Send</button>
            </span>
          </div>
          <p className="composer-hint">{MODES.find((m) => m.id === mode)!.hint} Runs in the background; the result appears here.</p>
        </div>
      )}

      {error && <p className="reply-error live-wide" role="alert">{error}</p>}
      {reply && <div className="live-wide"><ReplyPanel r={reply} onAgain={() => setComposing(true)} /></div>}
    </article>
  );
}
