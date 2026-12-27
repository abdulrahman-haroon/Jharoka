import { AgentIcon } from "./Agents";
import { useEffect, useState, type ReactNode } from "react";
import { agentSetup, connectHooks, disconnectHooks, hookStatus, type HookStatus } from "../api";
import { AlertIcon, CheckIcon } from "./Icons";

const HEARD_CHECK_MS = 4000;

export function CodexHooksCard({ status, setStatus }: { status: HookStatus | null; setStatus: (s: HookStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (f: (agent: "codex") => Promise<HookStatus>) => {
    setBusy(true);
    setError("");
    try {
      setStatus(await f("codex"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const connected = !!status && status.missing.length === 0;
  const partial = !!status && status.installed.length > 0 && !connected;
  const heard = connected && status.heard;

  useEffect(() => {
    if (!connected || heard) return;
    const timer = setInterval(() => { hookStatus("codex").then(setStatus).catch(() => {}); }, HEARD_CHECK_MS);
    return () => clearInterval(timer);
  }, [connected, heard, setStatus]);

  const trusted = connected && (status.trusted || heard);
  const step = !connected ? 0 : heard ? 3 : trusted ? 2 : 1;
  const steps: [string, ReactNode][] = [
    ["Connect", <>
      <p className="muted">Adds Jharoka's hook to <code>{status?.settings_path ?? "hooks.json"}</code>. Your other hooks stay, and the file is backed up.</p>
      {!connected && <button type="button" className="primary" disabled={busy} onClick={() => run(connectHooks)}>{partial ? "Repair connection" : "Connect"}</button>}
    </>],
    ["Allow the hooks in Codex", trusted ? <p className="muted">Done: Codex has allowed the Jharoka hooks.</p> : <>
      <p className="muted">Codex ignores a new hook until you allow it, once. The button opens Codex in a terminal window. In that window, use the arrow keys and Enter:</p>
      <ul className="plain muted">
        <li>Asked to trust the folder? Choose <strong>Yes</strong>.</li>
        <li>Choose <strong>Trust all and continue</strong>. If you don't see it, type <code>/hooks</code> and press Enter.</li>
        <li>Asked to set up a sandbox? Choose <strong>Quit</strong>.</li>
      </ul>
      {connected && <button type="button" className="primary" onClick={() => { setError(""); agentSetup("codex").catch((e) => setError(String(e))); }}>Open Codex to allow them</button>}
    </>],
    ["Restart ChatGPT and try it", <p className="muted">Right-click the ChatGPT icon next to the clock and choose <strong>Quit</strong> (closing the window is not enough). Open it again and send any message in Codex. This card changes to Working by itself.</p>],
  ];

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title agent-label"><AgentIcon provider="codex" size={16} />Codex hooks</h2>
        <span className={`pill ${heard ? "pill-ok" : "pill-warn"}`}>
          {heard ? <><CheckIcon /> Working</> : <><AlertIcon /> {trusted ? "Restart ChatGPT" : connected ? "Waiting for Codex" : partial ? "Partly connected" : "Not connected"}</>}
        </span>
      </div>
      <p className="muted">Instant Working / Needs you / Done and notifications for Codex. Permission prompts are still answered in Codex.</p>
      <ol className="hook-steps">
        {steps.map(([title, body], i) => (
          <li key={title} aria-current={step === i ? "step" : undefined}>
            <span className="num">{i < step ? <CheckIcon /> : i + 1}</span>
            <div><strong>{title}</strong>{body}</div>
          </li>
        ))}
      </ol>
      {(connected || partial) && <div className="setup-actions"><button type="button" className="ghost" disabled={busy} onClick={() => run(disconnectHooks)}>Disconnect</button></div>}
      {status?.backup_path && <p className="muted small">Backup saved: <code>{status.backup_path}</code></p>}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}
