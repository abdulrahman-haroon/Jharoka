import { useEffect, useState } from "react";
import {
  agentClis, agentSetup, connectHooks, disconnectHooks, getAutostart, getSettings, saveSettings, setAutostart,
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

const HOW: Record<string, string> = {
  claude: "Hooks + session logs: exact live states, approvals, cost, sub-agents. Status line: your real plan usage (5-hour and weekly limits).",
  codex: "Session logs: live state, cost estimate, and your real plan usage (5-hour and weekly limits).",
  copilot: "Session logs: live state, Needs you when it asks for permission, finished alerts, tokens, sub-agents, per-session logged AI credits, and an estimate of this month's AI credits. No cost estimate: Copilot bills in credits.",
};

const WHAT: Record<string, string> = {
  SessionStart: "a session opens",
  UserPromptSubmit: "you send a prompt → Working",
  Notification: "Claude is waiting for you → Needs you",
  PermissionRequest: "Claude asks to use a tool → approve here (if on)",
  Stop: "a task finishes → Done + notification",
  SessionEnd: "a session closes",
  StatusLine: "plan limits (5-hour, weekly); your own status line still shows",
};

type Tab = "general" | "voice" | "agents" | "notifications" | "approvals" | "limits" | "privacy" | "groups";
const TABS: [Tab, string, string][] = [
  ["general", "General", "Appearance and startup"],
  ["voice", "Voice", "Talk to Jharoka and hear replies"],
  ["agents", "Agents and hooks", "Connect your coding agents"],
  ["groups", "Project groups", "Sort projects by GitHub account"],
  ["notifications", "Notifications", "Sound, alerts and your phone"],
  ["approvals", "Approvals", "Answer permission prompts here"],
  ["limits", "Plan limits", "Usage bars and estimates"],
  ["privacy", "Privacy and history", "What is stored, what is not"],
];

type Props = { onGuide?: () => void; initialTab?: Tab; status: HookStatus | null; setStatus: (s: HookStatus) => void; recheck: () => void; sources: Source[] };

export function SetupView({ onGuide, initialTab = "general", status, setStatus, recheck, sources }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [clis, setClis] = useState<AgentCli[]>([]);
  const [setupError, setSetupError] = useState("");
  const loadClis = () => agentClis().then(setClis).catch(() => setClis([]));
  useEffect(() => { void loadClis(); }, []);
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

  return (
    <div className="settings">
      <nav className="settings-tabs" aria-label="Settings sections">
        {TABS.map(([id, label, hint]) => (
          <button key={id} type="button" className={`settings-tab ${tab === id ? "settings-tab-on" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
            <span className="settings-tab-name">{label}{id === "agents" && !connected && <span className="settings-flag" title="Not fully connected" />}</span>
            <span className="settings-tab-hint">{hint}</span>
          </button>
        ))}
      </nav>
      <div className="settings-body">
      {tab === "agents" && sources.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Connected agents</h2>
            <span className="muted">{sources.filter((x) => x.found).length} of {sources.length} found on this computer</span>
          </div>
          <p className="muted">
            Jharoka reads each agent's local session logs (read-only) as soon as they exist. Nothing to set up:
            install an agent, use it once, and it appears on the Live board.
          </p>
          <ul className="sources">
            {sources.map((x) => (
              <li key={x.path} className={x.found ? "ok" : "missing"}>
                <ProviderTag provider={x.provider} />
                <span className="source-main">
                  <strong>{x.label}</strong>
                  <span className="muted">{HOW[x.provider]}</span>
                  <code className="source-path" title={x.path}>{x.path}</code>
                </span>
                <span className={`pill ${x.found ? "pill-ok" : "pill-off"}`}>{x.found ? <><CheckIcon /> Found</> : "Not installed"}</span>
              </li>
            ))}
          </ul>
          <h3 className="card-title">Start chats from Jharoka</h3>
          <p className="muted">"Found" above only means the agent's session logs exist. To start a chat here, its command-line tool has to be installed and signed in too.</p>
          <ul className="sources">
            {clis.map((c) => (
              <li key={c.id} className={c.installed ? "ok" : "missing"}>
                <ProviderTag provider={c.id} />
                <span className="source-main">
                  <strong>{c.label}</strong>
                  <span className="muted">
                    {c.id === "codex" ? "Chats with Codex aren't supported yet. Its sessions still show on the Live board." : c.installed ? "Ready: pick it as the Agent when you start a new task." : c.id === "copilot" ? "Not set up. The button opens a terminal that runs `copilot`; follow it to install and sign in with your GitHub account (the same one VS Code uses), then press Check again." : "Not installed."}
                  </span>
                </span>
                {c.id === "copilot" && !c.installed && <button type="button" className="ghost" onClick={() => { setSetupError(""); agentSetup("copilot").catch((e) => setSetupError(String(e))); }}>Set up Copilot</button>}
                {c.id === "codex" ? <span className="pill pill-off">Not yet</span> : <span className={`pill ${c.installed ? "pill-ok" : "pill-off"}`}>{c.installed ? <><CheckIcon /> Ready</> : "Not ready"}</span>}
              </li>
            ))}
          </ul>
          <button type="button" className="ghost" onClick={() => void loadClis()}>Check again</button>
          {setupError && <p className="reply-error" role="alert">{setupError}</p>}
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
              <button className="primary" disabled={busy} onClick={() => run(connectHooks)}>Connect hooks</button>
            </div>
          </div>
        ) : (
          <div className="setup-actions">
            {!connected && <button className="primary" onClick={() => setConfirming(true)}>{partial ? "Repair connection…" : "Connect hooks…"}</button>}
            {(connected || partial) && <button className="ghost" disabled={busy} onClick={() => run(disconnectHooks)}>Disconnect</button>}
            <button className="ghost" onClick={recheck}>Check again</button>
          </div>
        )}
        {status?.backup_path && <p className="muted small">Backup saved: <code>{status.backup_path}</code></p>}
        {error && <p className="reply-error" role="alert">{error}</p>}
      </section>}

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
      {tab === "general" && <ShortcutsCard />}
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
          <li>Agent logs (Claude Code, Codex, Copilot) are only read. The only file Jharoka ever changes outside its own folder is Claude Code's settings.json, when you click Connect or Disconnect.</li>
          <li>Conversation text is shown only when you read, search or hand off a session. A copy is stored only while Keep history is on, and it leaves this computer only if you turn on "Include how it ended" for phone alerts.</li>
          <li>No network ports are opened; hooks talk to the app through a local file.</li>
        </ul>
      </section>}
      </div>
    </div>
  );
}
