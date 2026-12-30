import { EFFORTS } from "../features/models";
import { SearchSelect } from "./SearchSelect";
import { useCallback, useEffect, useState } from "react";
import { agentClis, openMicrophoneSettings, voiceClear, voiceHold, voiceInstall, voiceRemove, voiceState, voiceStatus, type AgentCli, type Intent, type VoiceSettings, type VoiceStatus, type VoiceView } from "../api";

type Props = { voice: VoiceSettings; save: (v: VoiceSettings) => Promise<void> };

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];

export function hotkeyFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.includes(e.key)) return null;
  const key = e.code.startsWith("Key") ? e.code.slice(3) : e.code.startsWith("Digit") ? e.code.slice(5) : e.code;
  const parts = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  return [...parts, key].join("+");
}

export function describeIntent(intent: Intent | null): string {
  switch (intent?.kind) {
    case "run": return `Start a task in ${intent.project}: ${intent.prompt}`;
    case "open": return `Open the project ${intent.project}`;
    case "clone": return `Clone ${intent.repo} from GitHub`;
    case "status": return "Show what is running";
    case "stop": return `Stop the running task in ${intent.project}`;
    case "compare": return `Open Compare for ${intent.project}${intent.prompt ? `: ${intent.prompt}` : ""}`;
    case "recall": return intent.what === "read" ? "Read the last reply aloud" : intent.what === "window" ? "Open the window for the last result" : "Show the last result";
    case "explore": return `Look into ${intent.project ?? "the project"}`;
    case "launch": return `Open ${intent.project ?? "the project"} in ${intent.tool === "vscode" ? "VS Code" : intent.tool === "visualstudio" ? "Visual Studio" : intent.tool}`;
    case "open_app": return `Open ${intent.name}`;
    case "confirm": return "Yes";
    case "cancel": return "Cancel";
    case "unknown": return "Not a command I know. Pick a project to use these words as a task, or say “ask Claude in <project> to …”.";
    default: return "";
  }
}

export type IntentQuestion = { before: string; bold: string; after: string };

export function intentQuestion(intent: Intent | null, suggest = ""): IntentQuestion {
  const ask = (before: string, bold: string, after: string) => ({ before, bold, after });
  switch (intent?.kind) {
    case "run": return ask("Send this to ", intent.project, "?");
    case "open": return ask("Open ", intent.project, "?");
    case "clone": return ask("Clone ", intent.repo, " from GitHub?");
    case "stop": return ask("Stop the running task in ", intent.project, "?");
    case "compare": return ask("Open Compare for ", intent.project, intent.prompt ? " with this task?" : "?");
    case "status": return ask("Show ", "what is running", "?");
    case "open_app": return ask("Open ", intent.name, "?");
    case "confirm": return ask("", "Yes", "");
    case "cancel": return ask("", "Cancel", "");
    case "unknown": return suggest ? ask("Send this to ", suggest, "?") : ask("Which project should Claude work on?", "", "");
    default: return ask("", "", "");
  }
}

const megabytes =(n: number) => `${Math.round(n / 1_048_576)} MB`;

export function VoiceCard({ voice, save }: Props) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [view, setView] = useState<VoiceView | null>(null);
  const [error, setError] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [clis, setClis] = useState<AgentCli[]>([]);
  useEffect(() => { agentClis().then(setClis).catch(() => {}); }, []);

  useEffect(() => {
    const tick = () => {
      voiceStatus().then(setStatus).catch(() => {});
      voiceState().then(setView).catch(() => {});
    };
    tick();
    const t = setInterval(tick, 400);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === "Escape") return setCapturing(false);
      const combo = hotkeyFromEvent(e);
      if (!combo) return;
      setCapturing(false);
      update({ hotkey: combo });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [capturing]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = useCallback((patch: Partial<VoiceSettings>) => {
    setError("");
    save({ ...voice, ...patch }).catch((e) => setError(String(e)));
  }, [save, voice]);

  const installed = status?.models.find((m) => m.id === voice.model)?.installed && status.engine;
  const busy = !!status?.installing;
  const percent = status?.installing && status.installing.total > 0 ? Math.min(100, Math.round((status.installing.done / status.installing.total) * 100)) : 0;

  return (
    <section className="card voice-card">
      <div className="card-head">
        <h2 className="card-title">Voice input</h2>
        <label className="switch">
          <input type="checkbox" role="switch" aria-label="Voice input" checked={voice.enabled} disabled={!status?.supported} onChange={(e) => update({ enabled: e.target.checked })} />
          <span aria-hidden="true" />
        </label>
      </div>
      <p className="muted">
        Hold a key anywhere in Windows, say what you want, and let go. Speech is turned into text on this computer. The microphone is open only while you hold the key, and no audio is kept or sent anywhere.
      </p>
      {status && !status.supported && <p className="callout">Voice input is available on Windows for now.</p>}

      {status?.supported && (
        <>
          <div className="voice-row" role="radiogroup" aria-label="Speech model">
            {status.models.filter((m) => m.id !== "preview").map((m) => (
              <label key={m.id} className={`agent-card ${voice.model === m.id ? "agent-card-on" : ""}`}>
                <input type="radio" name="voice-model" className="sr-only" checked={voice.model === m.id} disabled={busy} onChange={() => update({ model: m.id })} />
                <span className="agent-card-name">{m.label}</span>
                <span className="muted">{m.installed ? "Downloaded" : "Not downloaded"}</span>
              </label>
            ))}
          </div>

          {installed && !busy && status.gpu_supported && !status.gpu && (
            <p className="field-hint">
              You have an NVIDIA graphics card.{" "}
              <button type="button" className="link-btn" onClick={() => { setError(""); voiceInstall("gpu").catch((e) => setError(String(e))); }}>Download the graphics card engine (700 MB)</button>{" "}
              to get your text in well under a second. It needs about 2 GB free while installing.
            </p>
          )}
          {status.gpu && <p className="field-hint">Speech runs on your NVIDIA graphics card. If that fails, the processor is used.</p>}

          {installed && !busy && !status.gpu && !status?.models.find((m) => m.id === "preview")?.installed && (
            <p className="field-hint">
              Your words appear a few seconds late while you talk.{" "}
              <button type="button" className="link-btn" onClick={() => { setError(""); voiceInstall("preview").catch((e) => setError(String(e))); }}>Download the small live-words model (31 MB)</button>{" "}
              to see them almost as you say them. It is only used for the live preview; the model you chose still writes the final text.
            </p>
          )}

          {installed && !busy && voice.model !== "fast" && !status?.models.find((m) => m.id === "fast")?.installed && (
            <p className="field-hint">
              The text you see while speaking comes from the Fast model.{" "}
              <button type="button" className="link-btn" onClick={() => { setError(""); voiceInstall("fast").catch((e) => setError(String(e))); }}>Download it (181 MB)</button>{" "}
              to see your words appear as you talk. The More accurate model still writes the final text.
            </p>
          )}
          {!installed && !busy && (
            <div className="voice-row">
              <button type="button" className="primary" onClick={() => { setError(""); voiceInstall(voice.model).catch((e) => setError(String(e))); }}>Download the speech engine and model</button>
              <span className="field-hint">One time. Downloaded from GitHub and Hugging Face, and checked against a fixed checksum before use.</span>
            </div>
          )}
          {busy && status.installing && (
            <div className="voice-progress" role="status">
              <span>Downloading {status.installing.what}… {status.installing.total > 0 && `${megabytes(status.installing.done)} of ${megabytes(status.installing.total)}`}</span>
              <progress max={100} value={percent} />
            </div>
          )}

          <div className="voice-row">
            <span className="field-label">Talk key</span>
            <kbd>{capturing ? "Press the keys…" : voice.hotkey.split("+").join(" + ")}</kbd>
            <button type="button" className="ghost" onClick={() => setCapturing(!capturing)}>{capturing ? "Cancel" : "Change"}</button>
            {voice.enabled && !status.hotkey_active && <span className="key-warn">Not active. Another program may be using this combination.</span>}
          </div>

          <div className="voice-row" role="radiogroup" aria-label="How the talk key works">
            {([["hold", "Hold to talk", "Records while the key is down."], ["toggle", "Press to start, press to stop", "Stops by itself after 60 seconds."]] as const).map(([id, name, hint]) => (
              <label key={id} className={`agent-card ${voice.mode === id ? "agent-card-on" : ""}`}>
                <input type="radio" name="voice-mode" className="sr-only" checked={voice.mode === id} onChange={() => update({ mode: id })} />
                <span className="agent-card-name">{name}</span>
                <span className="muted">{hint}</span>
              </label>
            ))}
          </div>

          {voice.mode === "toggle" && (
            <>
              <label className="check-row">
                <input type="checkbox" checked={voice.auto_end} onChange={(e) => update({ auto_end: e.target.checked })} />
                Stop listening when I stop talking
              </label>
              <p className="field-hint">Off by default: the recording then ends only when you press the talk key again or click Done, so you can pause as long as you like. When on, it also ends after three seconds of silence once you have spoken, or after six seconds if you say nothing. The microphone is still only on between your two key presses, and the indicator is always visible.</p>
            </>
          )}
          <label className="check-row">
            <input type="checkbox" checked={voice.smart} onChange={(e) => update({ smart: e.target.checked })} />
            Let an assistant understand, answer and ask back
          </label>
          <p className="field-hint">Off by default. When a sentence isn't a command Jharoka knows, one very short message goes to the assistant you pick below, on your own plan, to work out what you meant. It can also answer a question from what Jharoka already shows, or ask you one short question, and remembers the last few sentences for ten minutes. Work on a project still goes through the project's own chat, its permissions and your confirmation.</p>
          {voice.smart && (
            <>
              <p className="field-label" id="assistant-label">Who understands you</p>
              <div className="agent-cards" role="radiogroup" aria-labelledby="assistant-label">
                {clis.map((c) => (
                  <label key={c.id} className={`agent-card ${voice.assistant === c.id ? "agent-card-on" : ""}`}>
                    <input type="radio" name="voice-assistant" className="sr-only" checked={voice.assistant === c.id} onChange={() => update({ assistant: c.id })} />
                    <span className="agent-card-name">{c.label}</span>
                    <span className="muted">{c.installed ? "Installed" : "Not installed"}</span>
                  </label>
                ))}
              </div>
              {clis.find((c) => c.id === voice.assistant && !c.installed) && (
                <p className="field-hint">
                  {clis.find((c) => c.id === voice.assistant)?.label} isn't installed on this computer, so loose sentences fall back to Jharoka's built-in commands.{" "}
                  <a href={clis.find((c) => c.id === voice.assistant)?.install_url} target="_blank" rel="noreferrer">How to install it</a>
                </p>
              )}
              {voice.assistant === "claude" ? (
                <>
                  <p className="field-label" id="assistant-model-label">Model</p>
                  <div className="agent-cards agent-cards-2" role="radiogroup" aria-labelledby="assistant-model-label">
                    {([["haiku", "Haiku", "Fastest and cheapest. Right for most sentences."], ["sonnet", "Sonnet", "Understands more. A little slower, costs more."]] as const).map(([id, name, hint]) => (
                      <label key={id} className={`agent-card ${voice.assistant_model === id ? "agent-card-on" : ""}`}>
                        <input type="radio" name="voice-assistant-model" className="sr-only" checked={voice.assistant_model === id} onChange={() => update({ assistant_model: id })} />
                        <span className="agent-card-name">{name}</span>
                        <span className="muted">{hint}</span>
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <label className="field-label" htmlFor="assistant-model-other">Model (optional)</label>
                  <input id="assistant-model-other" className="text-input" type="text" value={voice.assistant_model_other} maxLength={40} placeholder="Leave empty to use its own default" onChange={(e) => update({ assistant_model_other: e.target.value.trim() })} />
                </>
              )}
              <p className="field-label" id="assistant-effort-label">Effort</p>
              <SearchSelect className="sh-input" label="Effort" value={voice.assistant_effort} onChange={(v) => update({ assistant_effort: v })} options={EFFORTS.map((f) => ({ value: f.id, label: f.label }))} />
              <p className="field-hint">Only this one short message per sentence goes to {clis.find((c) => c.id === voice.assistant)?.label ?? "the assistant"}, with no tools. Real work on a project still runs in that project's own chat.</p>
            </>
          )}

          <label className="check-row">
            <input type="checkbox" checked={voice.follow_up} onChange={(e) => update({ follow_up: e.target.checked })} />
            Listen for my answer after Jharoka asks a question
          </label>
          <p className="field-hint">Off by default. Needs spoken replies. When Jharoka asks you something out loud (for example “Send this to X? Say yes”), the microphone opens for a few seconds once it has finished speaking, with the indicator showing. It never opens after a statement, at most twice in a row, and closes by itself if you say nothing.</p>
          <label className="check-row">
            <input type="checkbox" checked={voice.auto_start} onChange={(e) => update({ auto_start: e.target.checked })} />
            Start spoken tasks without asking
          </label>
          <p className="field-hint">Off by default. When on, a task you speak goes straight to the project you are looking at (or the one you name), and continues that project's open chat if there is one. Jharoka keeps working in the background and tells you when it finishes. Edits inside the project still happen on their own; commands and anything outside the folder still wait for your click. Stop, clone and compare always ask first.</p>

          {voice.enabled && installed && (
            <div className="voice-test">
              {voice.mode === "toggle" ? (
                <button type="button" className="ghost voice-hold" onClick={() => voiceHold(true).catch((err) => setError(String(err)))}>
                  {view?.phase === "listening" ? "Press here to stop" : "Press here to start talking, or use the talk key"}
                </button>
              ) : (
                <button
                  type="button"
                  className="ghost voice-hold"
                  onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); voiceHold(true).catch((err) => setError(String(err))); }}
                  onPointerUp={() => voiceHold(false).catch(() => {})}
                  onPointerCancel={() => voiceHold(false).catch(() => {})}
                >
                  Hold here to talk, or use the talk key
                </button>
              )}
              {view && view.phase !== "idle" && (
                <div className="voice-result" role="status" aria-live="polite">
                  {view.phase === "listening" && <p><strong>Listening…</strong> let go when you are done.</p>}
                  {view.phase === "working" && <p><strong>Working out what you said…</strong></p>}
                  {view.phase === "failed" && (
                    <>
                      <p className="reply-error">{view.error}</p>
                      <p className="muted">{view.fix}</p>
                      {view.fix.includes("Privacy") && <button type="button" className="ghost voice-fix" onClick={() => openMicrophoneSettings().catch((e) => setError(String(e)))}>Open microphone settings</button>}
                    </>
                  )}
                  {view.phase === "ready" && (
                    <>
                      <p><span className="muted">Heard:</span> “{view.transcript}”</p>
                      <p><span className="muted">Would do:</span> {describeIntent(view.intent)}</p>
                      {view.took_ms !== null && <p className="muted">Took {(view.took_ms / 1000).toFixed(1)} s to understand.{view.took_ms > 4000 && voice.model === "accurate" && " The Fast model is quicker."}</p>}
                    </>
                  )}
                  {(view.phase === "ready" || view.phase === "failed") && <button type="button" className="link-btn" onClick={() => voiceClear()}>Clear</button>}
                </div>
              )}
            </div>
          )}

          {installed && !busy && <button type="button" className="link-btn" onClick={() => voiceRemove().catch((e) => setError(String(e)))}>Delete downloaded speech files</button>}
        </>
      )}
      {(error || status?.error) && <p className="reply-error" role="alert">{error || status?.error}</p>}
    </section>
  );
}
