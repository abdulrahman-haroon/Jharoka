import { AgentIcon } from "../components/Agents";
import { useEffect, useState } from "react";
import {
  agentClis, agentSetup, connectHooks, disconnectHooks, getAutostart, getSettings, hookStatus, saveSettings, setAutostart,
  type AgentCli, type HookStatus, type Settings, type Source,
} from "../api";
import { AlertIcon, CheckIcon } from "../components/Icons";
import { PhoneCard } from "../components/PhoneCard";
import { ApprovalsSettingsCard } from "../components/ApprovalsSettingsCard";
import { SoundCard } from "../components/SoundCard";
import { AlertsCard } from "../components/AlertsCard";
import { ShortcutsCard } from "../components/ShortcutsCard";
import { VoiceCard } from "../components/VoiceCard";
import { SpeakCard } from "../components/SpeakCard";
import { PlanLimitsCard } from "../components/PlanLimitsCard";
import { ProviderTag } from "../components/Agents";
import { GithubCard } from "../components/GithubCard";
import { HistoryCard } from "../components/HistoryCard";
import { AppearanceCard } from "../components/AppearanceCard";
import { GroupsCard } from "../components/GroupsCard";
import { PluginsCard } from "../components/PluginsCard";
import { CodexHooksCard } from "../components/CodexHooksCard";

const WHAT: Record<string, string> = {
  SessionStart: "a session opens",
  UserPromptSubmit: "you send a prompt → Working",
  Notification: "Claude is waiting for you → Needs you",
  PermissionRequest: "Claude asks to use a tool → approve here (if on)",
  Stop: "a task finishes → Done + notification",
  SessionEnd: "a session closes",
  StatusLine: "plan limits (5-hour, weekly); your own status line still shows",
};

type Tab = "general" | "voice" | "agents" | "notifications" | "approvals" | "limits" | "privacy" | "groups" | "shortcuts";
const TABS: [Tab, string, string][] = [
  ["agents", "Agents and hooks", "Connect your coding agents"],
  ["general", "General", "Appearance and startup"],
  ["shortcuts", "Keyboard shortcuts", "Every key in one place"],
  ["voice", "Voice", "Talk to Jharoka and hear replies"],
  ["groups", "Projects", "Groups and hidden projects"],
  ["notifications", "Notifications", "Sound, alerts and your phone"],
  ["approvals", "Approvals", "Answer permission prompts here"],
  ["limits", "Plan limits", "Usage bars and estimates"],
  ["privacy", "Privacy and history", "What is stored, what is not"],
];

type Props = { onGuide?: () => void; initialTab?: Tab; status: HookStatus | null; setStatus: (s: HookStatus) => void; recheck: () => void; sources: Source[] };

const AGENTS: { id: "claude" | "copilot" | "codex"; label: string; note: string }[] = [
  { id: "claude", label: "Claude Code", note: "Live states, approvals, cost and plan usage. New chats and continuing old ones." },
  { id: "copilot", label: "GitHub Copilot", note: "Live states, credits and tokens. New chats and continuing Copilot CLI chats (preview)." },
  { id: "codex", label: "Codex", note: "Live states, cost and plan usage from its logs. New chats and continuing Codex chats." },
];

export function SetupView({ onGuide, initialTab = "agents", status, setStatus, recheck, sources }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [clis, setClis] = useState<AgentCli[]>([]);
  const [setupError, setSetupError] = useState("");
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState("");
  const loadClis = () => {
    setChecking(true);
    return agentClis()
      .then((found) => { setClis(found); setSetupError(""); setCheckedAt(new Date().toLocaleTimeString()); })
      .catch((e) => setSetupError(`The check failed: ${String(e)}`))
      .finally(() => setChecking(false));
  };
  useEffect(() => { void loadClis(); }, []);
  const [codex, setCodex] = useState<HookStatus | null>(null);
  useEffect(() => { hookStatus("codex").then(setCodex).catch(() => {}); }, []);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autostart, setAuto] = useState<boolean | null>(null);
  useEffect(() => { getAutostart().then(setAuto).catch(() => setAuto(null)); }, []);
  // One owner for app settings, so the cards never overwrite each other's changes.
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => { getSettings().then(setSettings).catch((e) => setError(String(e))); }, []);
  const savePart = async (patch: Partial<Settings>) => {
    if (!settings) return;
    // On top of the saved settings, not our copy: the widget's bell may have changed sound since.
    setSettings(await saveSettings({ ...(await getSettings()), ...patch }));
  };

  const connected = !!status && status.missing.length === 0;
  const partial = !!status && status.installed.length > 0 && !connected;
  // The status line only feeds plan limits; alerts need just the event hooks.
  const eventHooksConnected = !!status && status.missing.every((m) => m === "StatusLine");

  const run = async (f: () => Promise<HookStatus>) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await f());
      setConfirming(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const connections: [string, boolean, string][] = [
    ["Claude Code", connected, connected ? "connected" : partial ? "partly connected" : "not connected"],
    ["Codex", !!codex?.heard && codex.missing.length === 0, !codex || codex.installed.length === 0 ? "not connected" : codex.missing.length ? "partly connected" : codex.heard ? "connected" : codex.trusted ? "restart ChatGPT" : "allow in Codex"],
  ];

  return (
    <div className="settings">
      <nav className="settings-tabs" aria-label="Settings sections">
        {TABS.map(([id, label, hint]) => (
          <button key={id} type="button" className={`settings-tab ${id === "agents" ? "settings-tab-key" : ""} ${tab === id ? "settings-tab-on" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
            <span className="settings-tab-name">{label}</span>
            {id === "agents"
              ? connections.map(([name, ok, state]) => <span key={name} className={`settings-conn ${ok ? "settings-conn-ok" : ""}`}><i aria-hidden="true" /><AgentIcon provider={name === "Codex" ? "codex" : "claude"} size={11} />{name}: {state}</span>)
              : <span className="settings-tab-hint">{hint}</span>}
          </button>
        ))}
      </nav>
      <div className="settings-body">
      {tab === "agents" && sources.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Agents</h2>
            <button type="button" className="ghost" disabled={checking} onClick={() => void loadClis()}>{checking ? "Checking…" : "Check again"}</button>
          </div>
          {checkedAt && <p className="muted" role="status">Last checked at {checkedAt}.</p>}
          <p className="muted">Jharoka reads each agent's session logs on its own. To start or continue chats here, the agent's command-line tool must also be installed and signed in.</p>
          <ul className="agent-rows">
            {AGENTS.map((a) => {
              const seen = sources.some((x) => x.provider === a.id && x.found);
              const cli = clis.find((c) => c.id === a.id);
              const ready = !!cli?.installed;
              return (
                <li key={a.id} className="agent-row">
                  <ProviderTag provider={a.id} />
                  <span className="agent-main">
                    <strong>{a.label}</strong>
                    <span className="muted">{a.note}</span>
                    {cli?.problem && <span className="agent-problem">{cli.problem}</span>}
                    {cli?.problem && <span className="muted">Fix that, then press Check again. If you just installed it, restart Jharoka. Disconnecting hooks does not change this: hooks only watch chats.</span>}
                  </span>
                  <span className="agent-status">
                    <span className={`pill ${seen ? "pill-ok" : "pill-off"}`}>{seen ? <><CheckIcon /> Sessions seen</> : "No sessions yet"}</span>
                    <span className={`pill ${ready ? "pill-ok" : "pill-warn"}`}>{ready ? <><CheckIcon /> Chats ready</> : "Chats: not set up"}</span>
                    {a.id === "copilot" && !ready && <button type="button" className="ghost" onClick={() => { setSetupError(""); agentSetup("copilot").catch((e) => setSetupError(String(e))); }}>Set up</button>}
                  </span>
                </li>
              );
            })}
          </ul>
          {setupError && <p className="reply-error" role="alert">{setupError}</p>}
          <details className="agent-paths">
            <summary>Where Jharoka reads sessions from</summary>
            <ul className="sources">
              {sources.map((x) => (
                <li key={x.path} className={x.found ? "ok" : "missing"}>
                  <span className="source-main"><strong>{x.label}</strong><code className="source-path" title={x.path}>{x.path}</code></span>
                  <span className={`pill ${x.found ? "pill-ok" : "pill-off"}`}>{x.found ? "Found" : "Not found"}</span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {tab === "agents" && <section className="card">
        <div className="card-head">
          <h2 className="card-title">Claude Code hooks</h2>
          <span className={`pill ${connected ? "pill-ok" : "pill-warn"}`}>
            {connected ? <><CheckIcon /> Connected</> : partial ? <><AlertIcon /> Partly connected</> : <><AlertIcon /> Not connected</>}
          </span>
        </div>
        <p className="muted">
          Hooks tell Jharoka the moment a session changes state: instant Working / Needs you / Done, and
          notifications. Without them, states are inferred from the logs.
        </p>

        <ul className="checklist">
          {Object.keys(WHAT).map((e) => {
            const ok = status?.installed.includes(e);
            return (
              <li key={e} className={ok ? "ok" : "missing"}>
                {ok ? <CheckIcon /> : <AlertIcon />}
                <code>{e}</code>
                <span className="muted">{WHAT[e]}</span>
                <span className="checklist-state">{ok ? "Connected" : "Not set up"}</span>
              </li>
            );
          })}
        </ul>

        {confirming ? (
          <div className="confirm" role="dialog" aria-label="Confirm connecting hooks">
            <p><strong>Jharoka will:</strong></p>
            <ul className="plain">
              <li>Back up <code>{status?.settings_path ?? "settings.json"}</code> next to it (timestamped copy).</li>
              <li>Add one Jharoka hook to each of the 6 events above. Your other settings and hooks stay exactly as they are.</li>
              <li>Point the status line at Jharoka's small wrapper, which saves your plan-limit numbers and then runs your own status line (if you have one) unchanged. Disconnect puts yours back.</li>
              <li>Install the hook scripts into Jharoka's own data folder, so they keep working wherever this app lives.</li>
            </ul>
            <p className="muted">New Claude Code sessions pick it up. Already-open sessions need a restart. You can disconnect at any time.</p>
            <div className="confirm-actions">
              <button className="ghost" onClick={() => setConfirming(false)}>Cancel</button>
              <button className="primary" disabled={busy} onClick={() => run(() => connectHooks())}>Connect hooks</button>
            </div>
          </div>
        ) : (
          <div className="setup-actions">
            {!connected && <button className="primary" onClick={() => setConfirming(true)}>{partial ? "Repair connection…" : "Connect hooks…"}</button>}
            {(connected || partial) && <button className="ghost" disabled={busy} onClick={() => run(() => disconnectHooks())}>Disconnect</button>}
            <button className="ghost" onClick={recheck}>Check again</button>
          </div>
        )}
        {status?.backup_path && <p className="muted small">Backup saved: <code>{status.backup_path}</code></p>}
        {error && <p className="reply-error" role="alert">{error}</p>}
      </section>}

      {tab === "agents" && <CodexHooksCard status={codex} setStatus={setCodex} />}
      {tab === "agents" && <PluginsCard />}
      {tab === "groups" && <GroupsCard />}

      {tab === "general" && onGuide && (
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Setup guide</h2>
            <button type="button" className="ghost" onClick={onGuide}>Open the guide</button>
          </div>
          <p className="muted">A short walk through connecting your agents, notifications and voice. Run it again any time.</p>
        </section>
      )}
      {tab === "general" && <AppearanceCard />}
      {tab === "shortcuts" && <ShortcutsCard />}
      {settings && tab === "voice" && <VoiceCard voice={settings.voice} save={(voice) => savePart({ voice })} />}
      {settings && tab === "voice" && <SpeakCard speak={settings.speak} save={(speak) => savePart({ speak })} />}

      {tab === "general" && <section className="card">
        <div className="card-head">
          <h2 className="card-title">Start with Windows</h2>
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              checked={!!autostart}
              disabled={autostart === null}
              onChange={(e) => setAutostart(e.target.checked).then(setAuto).catch((err) => setError(String(err)))}
            />
            <span aria-hidden="true" />
          </label>
        </div>
        <p className="muted">Starts quietly in the tray when you sign in, so notifications and the Live board are always ready.</p>
      </section>}

      {settings && tab === "notifications" && (
        <>
          <SoundCard sound={settings.sound} save={(sound) => savePart({ sound })} />
          <AlertsCard alerts={settings.alerts} save={(alerts) => savePart({ alerts })} />
          <PhoneCard push={settings.push} save={(push) => savePart({ push })} hooksConnected={eventHooksConnected} />
        </>
      )}
      {settings && tab === "approvals" && (
        <ApprovalsSettingsCard
          approvals={settings.approvals}
          save={(approvals) => savePart({ approvals })}
          hookReady={!!status?.installed.includes("PermissionRequest")}
        />
      )}
      {settings && tab === "limits" && (
        <PlanLimitsCard limits={settings.limits} save={(limits) => savePart({ limits })} statusLineReady={!!status?.installed.includes("StatusLine")} />
      )}
      {settings && tab === "privacy" && <GithubCard github={settings.github} save={(github) => savePart({ github })} />}
      {settings && tab === "privacy" && <HistoryCard history={settings.history} save={(history) => savePart({ history })} />}

      {tab === "privacy" && <section className="card">
        <h2 className="card-title">Privacy</h2>
        <ul className="plain">
          <li>No telemetry or network listeners. Network requests are limited to update checks, opt-in phone notifications, and opt-in GitHub activity using your existing GitHub CLI sign-in. Pull request snippets are fetched only when you request a preview.</li>
          <li>Agent logs (Claude Code, Codex, Copilot) are only read. The only files Jharoka changes outside its own folder are Claude Code's settings.json and Codex's hooks.json, when you click Connect or Disconnect.</li>
          <li>Conversation text is shown only when you read, search or hand off a session. A copy is stored only while Keep history is on, and it leaves this computer only if you turn on "Include how it ended" for phone alerts.</li>
          <li>No network ports are opened; hooks talk to the app through a local file.</li>
        </ul>
      </section>}
      </div>
    </div>
  );
}
