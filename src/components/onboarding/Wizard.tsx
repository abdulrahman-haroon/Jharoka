import { useEffect, useState, type ReactNode } from "react";
import { claudePlugins, connectHooks, ttsTest, voiceInstall, voiceStatus, type HookStatus, type Plugin, type VoiceStatus } from "../../api";
import { hotkeyLabel } from "../../features/voice";
import { AgentsArt, ConnectArt, DoneArt, NotifyArt, PluginsArt, SpeakArt, VoiceArt, WelcomeArt } from "./Art";
import { STEPS, type Setup } from "./useSetup";

type Props = { setup: Setup; hooks: HookStatus | null; setHooks: (s: HookStatus) => void; start: number; onClose: () => void; onSettings: (tab: "voice" | "agents" | "notifications") => void };

const ART = [WelcomeArt, AgentsArt, ConnectArt, NotifyArt, VoiceArt, SpeakArt, PluginsArt, DoneArt];
const TITLES = ["Welcome to Jharoka", "Your coding agents", "Connect Claude Code", "Notifications", "Talk to your agents", "Hear replies out loud", "Your Claude Code plugins", "You're all set"];

function Pill({ tone, children }: { tone: "ok" | "todo" | "off"; children: ReactNode }) {
  return <span className={`ob-pill ob-pill-${tone}`}>{children}</span>;
}

function Row({ title, hint, pill, action }: { title: string; hint?: string; pill?: ReactNode; action?: ReactNode }) {
  return (
    <li className="ob-row">
      <div className="ob-row-main">
        <b>{title}</b>
        {hint && <span>{hint}</span>}
      </div>
      {pill}
      {action}
    </li>
  );
}

function Choice({ on, title, hint, onClick }: { on: boolean; title: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`ob-choice ${on ? "ob-choice-on" : ""}`} onClick={onClick}>
      <b>{title}</b>
      <span>{hint}</span>
    </button>
  );
}

export function Wizard({ setup, hooks, setHooks, start, onClose, onSettings }: Props) {
  const [step, setStep] = useState(Math.min(Math.max(start, 0), STEPS.length - 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(setup.voice);
  const Art = ART[step];
  const s = setup.settings;
  const state = (id: string) => setup.items.find((i) => i.id === id)?.state;

  useEffect(() => { if (step === 6) claudePlugins().then(setPlugins).catch(() => setPlugins([])); }, [step]);
  useEffect(() => {
    if (step !== 4) return;
    const tick = () => voiceStatus().then(setVoice).catch(() => {});
    tick();
    const t = setInterval(tick, 800);
    return () => clearInterval(t);
  }, [step]);
  useEffect(() => { const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [onClose]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await f(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const go = (to: number) => { setError(""); setStep(Math.min(Math.max(to, 0), STEPS.length - 1)); };
  const finish = () => { setup.finish(); onClose(); };

  const clis = setup.clis;
  const eventHooks = !!hooks && hooks.missing.every((m) => m === "StatusLine");
  const fast = voice?.models.find((m) => m.id === s?.voice.model);
  const small = voice?.models.find((m) => m.id === "preview");
  const downloading = !!voice?.installing;
  const voiceReady = !!voice?.engine && !!fast?.installed;
  const firstAgent = (clis.find((c) => c.installed)?.id ?? "claude") as "claude" | "copilot" | "codex";
  const last = step === STEPS.length - 1;

  return (
    <div className="ob-scrim" role="dialog" aria-modal="true" aria-label="Set up Jharoka">
      <div className="ob-panel sh-glass">
        <div className="ob-art-wrap"><Art /></div>
        <div className="ob-body">
          <p className="ob-step">Step {step + 1} of {STEPS.length}</p>
          <h2 className="ob-title">{last && setup.items.some((i) => i.state === "todo") ? "Almost there" : TITLES[step]}</h2>

          {step === 0 && (
            <>
              <p className="ob-lead">Jharoka sits in your tray and tells you the moment a coding agent finishes, needs your answer, or goes quiet. You can also talk to your agents from anywhere in Windows.</p>
              <ul className="ob-points">
                <li>Everything stays on this computer unless you turn something on.</li>
                <li>It takes about two minutes, and every choice can be changed later.</li>
              </ul>
            </>
          )}

          {step === 1 && (
            <>
              <p className="ob-lead">Jharoka works with the agents you already use. It only reads their session logs.</p>
              <ul className="ob-rows">
                {clis.map((c) => (
                  <Row key={c.id} title={c.label} hint={c.installed ? "Found on this computer" : "Not found on this computer"} pill={<Pill tone={c.installed ? "ok" : "off"}>{c.installed ? "Installed" : "Not installed"}</Pill>}
                    action={!c.installed ? <a className="ob-link" href={c.install_url} target="_blank" rel="noreferrer">How to install</a> : undefined} />
                ))}
              </ul>
              {!clis.some((c) => c.installed) && <p className="ob-warn">No agent was found. Install one, use it once, then check again.</p>}
              <div className="ob-actions"><button type="button" className="sh-btn" onClick={setup.refresh}>Check again</button></div>
            </>
          )}

          {step === 2 && (
            <>
              {!setup.claudeHere ? (
                <p className="ob-lead">Claude Code wasn't found on this computer, so there is nothing to connect. You can skip this step.</p>
              ) : (
                <>
                  <p className="ob-lead">Claude Code can tell Jharoka the moment something changes, through small “hooks”. That is what makes Working, Needs you and Done instant.</p>
                  <ul className="ob-points">
                    <li>Jharoka backs up Claude Code's <code>settings.json</code> first, then adds its own hooks. Your other settings stay as they are.</li>
                    <li>You can disconnect at any time in Settings.</li>
                  </ul>
                  <ul className="ob-rows">
                    <Row title="Claude Code hooks" hint={eventHooks ? "New sessions pick this up. Open ones need a restart." : "Needed for instant states and alerts."} pill={<Pill tone={eventHooks ? "ok" : "todo"}>{eventHooks ? "Connected" : "Not connected"}</Pill>}
                      action={!eventHooks ? <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => run(async () => setHooks(await connectHooks()))}>Connect</button> : undefined} />
                  </ul>
                </>
              )}
            </>
          )}

          {step === 3 && s && (
            <>
              <p className="ob-lead">Do you want a sound and a desktop alert when an agent finishes or needs your answer?</p>
              <div className="ob-choices" role="radiogroup" aria-label="Notifications">
                <Choice on={state("notify") === "done"} title="Yes, notify me" hint="A short sound, plus an alert you can click." onClick={() => run(async () => { await setup.save({ sound: { ...s.sound, enabled: true, on_done: true, on_needs_you: true } }); setup.decide("notify", "yes"); })} />
                <Choice on={state("notify") === "declined"} title="No thanks" hint="Stay quiet. I'll check the board myself." onClick={() => run(async () => { await setup.save({ sound: { ...s.sound, enabled: false } }); setup.decide("notify", "no"); })} />
              </div>
              <p className="ob-note">Quiet hours and phone alerts are in Settings, Notifications.</p>
            </>
          )}

          {step === 4 && s && (
            <>
              <p className="ob-lead">Press <kbd>{hotkeyLabel(s.voice.hotkey)}</kbd> anywhere, say what you want, then click <b>Done</b>. Speech is turned into text on this computer.</p>
              <ul className="ob-rows">
                <Row title="Speech model" hint="About 210 MB, one time. Checked before use." pill={<Pill tone={voiceReady ? "ok" : downloading ? "todo" : "off"}>{voiceReady ? "Downloaded" : downloading ? "Downloading…" : "Not downloaded"}</Pill>}
                  action={!voiceReady && !downloading ? <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => run(async () => { await voiceInstall("fast"); await voiceInstall("preview"); })}>Download</button> : undefined} />
                <Row title="Live words while you talk" hint="Small extra model, 31 MB. Optional." pill={<Pill tone={small?.installed ? "ok" : "off"}>{small?.installed ? "Downloaded" : "Optional"}</Pill>} />
              </ul>
              {downloading && voice?.installing && <progress className="ob-progress" max={voice.installing.total || 1} value={voice.installing.done} />}
              {voice?.error && <p className="ob-warn">{voice.error}</p>}
              <p className="ob-sub">Turn voice on?</p>
              <div className="ob-choices" role="radiogroup" aria-label="Voice">
                <Choice on={s.voice.enabled} title="Yes, turn it on" hint={voiceReady ? "Start talking with the key above." : "Works once the download finishes."} onClick={() => run(async () => { await setup.save({ voice: { ...s.voice, enabled: true, smart: true, assistant: firstAgent } }); setup.decide("voice", "yes"); })} />
                <Choice on={!s.voice.enabled && state("voice") === "declined"} title="No thanks" hint="I'll type instead." onClick={() => run(async () => { await setup.save({ voice: { ...s.voice, enabled: false } }); setup.decide("voice", "no"); })} />
              </div>
              <p className="ob-note">Which assistant understands you (Claude, Copilot or Codex) is in <button type="button" className="link-btn" onClick={() => { finish(); onSettings("voice"); }}>Settings, Voice</button>.</p>
            </>
          )}

          {step === 5 && s && (
            <>
              <p className="ob-lead">Jharoka can say a short line out loud when an agent finishes, or when it needs your OK. Code is never read aloud.</p>
              <div className="ob-choices" role="radiogroup" aria-label="Spoken replies">
                <Choice on={s.speak.enabled} title="Yes, speak" hint="Short lines when an agent finishes or asks you something." onClick={() => run(async () => { const speak = { ...s.speak, enabled: true }; await setup.save({ speak }); setup.decide("spoken", "yes"); await ttsTest(speak).catch(() => {}); })} />
                <Choice on={!s.speak.enabled && state("spoken") === "declined"} title="No, stay silent" hint="Text on screen only." onClick={() => run(async () => { await setup.save({ speak: { ...s.speak, enabled: false } }); setup.decide("spoken", "no"); })} />
              </div>
              <p className="ob-note">Voice, speed and volume are in Settings, Voice.</p>
            </>
          )}

          {step === 6 && (
            <>
              <p className="ob-lead">Chats you start from Jharoka run the same Claude Code with your own settings, so the plugins you turned on in VS Code or the terminal load here too.</p>
              {plugins === null && <p className="ob-note">Reading your plugins…</p>}
              {plugins && plugins.length === 0 && <p className="ob-lead">No plugins are installed in Claude Code on this computer.</p>}
              {plugins && plugins.length > 0 && (
                <div className="ob-chips">
                  {plugins.map((p) => <span key={p.id} className={`ob-chip ${p.enabled ? "" : "ob-chip-off"}`} title={p.description}>{p.name}{p.enabled ? "" : " (off)"}</span>)}
                </div>
              )}
              <p className="ob-note">Click “plugins” in the top bar any time to see what each one adds.</p>
            </>
          )}

          {step === 7 && (
            <>
              <ul className="ob-rows">
                {setup.items.map((i) => (
                  <Row key={i.id} title={i.title} pill={<Pill tone={i.state === "done" ? "ok" : i.state === "declined" ? "off" : "todo"}>{i.state === "done" ? "Done" : i.state === "declined" ? "Skipped" : "Not done yet"}</Pill>} />
                ))}
              </ul>
              <p className="ob-note">Anything not done stays pinned at the top until you finish or skip it. Reopen this guide from Settings any time.</p>
            </>
          )}

          {error && <p className="ob-warn" role="alert">{error}</p>}
        </div>
        <footer className="ob-foot">
          <button type="button" className="sh-btn sh-ghost" onClick={onClose}>{last ? "Close" : "Not now"}</button>
          <span className="ob-dots" aria-hidden="true">{STEPS.map((_, i) => <i key={i} className={i === step ? "ob-dot-on" : ""} />)}</span>
          {step > 0 && <button type="button" className="sh-btn" onClick={() => go(step - 1)}>Back</button>}
          {!last ? <button type="button" className="sh-btn sh-pri" disabled={busy} onClick={() => go(step + 1)}>{step === 0 ? "Get started" : "Next"}</button> : <button type="button" className="sh-btn sh-pri" onClick={finish}>Finish</button>}
        </footer>
      </div>
    </div>
  );
}
