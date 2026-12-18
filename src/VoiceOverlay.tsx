import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { voiceClear, voiceConfirm, voiceOverlayHeight, voiceState, type VoiceView } from "./api";
import { describeIntent } from "./components/VoiceCard";
import { CheckIcon, MicIcon, SpinIcon } from "./components/Icons";

const BARS = [0.55, 0.8, 1, 0.8, 0.55];
const LINGER_MS = 7000;
const CONFIRM_LINGER_MS = 45000;
const MAX_CHOICES = 6;

function heightFor(view: VoiceView | null) {
  if (!view) return 118;
  if (view.phase === "ready" && view.confirm) return view.intent?.kind === "unknown" ? 250 : 178;
  if (view.phase === "ready" || view.phase === "done" || view.phase === "failed") return 150;
  return 118;
}

export default function VoiceOverlay() {
  const [view, setView] = useState<VoiceView | null>(null);
  const [workingSince, setWorkingSince] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const phase = view?.phase ?? "idle";
  const seq = view?.seq ?? 0;
  const confirming = phase === "ready" && !!view?.confirm;
  const height = heightFor(view);

  useEffect(() => {
    const tick = () => voiceState().then(setView).catch(() => {});
    tick();
    const t = setInterval(tick, 120);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { voiceOverlayHeight(height).catch(() => {}); }, [height]);
  useEffect(() => setError(""), [seq, phase]);

  useEffect(() => {
    if (phase === "working") setWorkingSince(Date.now());
    if (phase === "idle") getCurrentWindow().hide().catch(() => {});
    if (phase === "ready" || phase === "failed" || phase === "done") {
      const t = setTimeout(() => {
        if (confirming) voiceClear().catch(() => {});
        getCurrentWindow().hide().catch(() => {});
      }, confirming ? CONFIRM_LINGER_MS : LINGER_MS);
      return () => clearTimeout(t);
    }
  }, [phase, seq, confirming]);

  useEffect(() => {
    if (phase !== "working") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase]);

  if (!view || phase === "idle") return <div className="voice-overlay voice-empty" />;
  const level = Math.sqrt(Math.min(1, view.level * 4));
  const answer = (project: string | null) => voiceConfirm(project).catch((e) => setError(String(e)));
  const unknown = view.intent?.kind === "unknown";
  const dismiss = () => { voiceClear().catch(() => {}); getCurrentWindow().hide().catch(() => {}); };

  return (
    <div className={`voice-overlay voice-${phase}`} role="status" aria-live="polite">
      <div className="voice-main">
        <span className="voice-badge" aria-hidden="true">{phase === "working" ? <SpinIcon size={20} /> : phase === "done" ? <CheckIcon size={20} /> : <MicIcon size={20} />}</span>
        <span className="voice-body">
          {phase === "listening" && (
            <>
              <strong>Microphone is on</strong>
              <span className="voice-sub">{view.toggle ? "Speak now. Press the talk key again when you are done." : "Speak now. Let go of the key when you are done."}</span>
            </>
          )}
          {phase === "working" && (
            <>
              <strong>{view.busy || "Microphone is off. Understanding you…"}</strong>
              <span className="voice-sub">{Math.max(0, Math.round((now - workingSince) / 1000))} s so far</span>
            </>
          )}
          {phase === "ready" && (
            <>
              <strong className="voice-heard">“{view.transcript}”</strong>
              <span className="voice-sub">{describeIntent(view.intent)}</span>
            </>
          )}
          {phase === "done" && <strong>{view.outcome}</strong>}
          {phase === "failed" && (
            <>
              <strong>{view.error}</strong>
              <span className="voice-sub">{view.fix}</span>
            </>
          )}
        </span>
        {phase === "listening" && (
          <span className="voice-bars" aria-hidden="true">
            {BARS.map((weight, i) => <i key={i} style={{ transform: `scaleY(${0.15 + 0.85 * level * weight})` }} />)}
          </span>
        )}
      </div>
      {confirming && unknown && (
        <div className="voice-choices" role="group" aria-label="Start this as a task in">
          {view.choices.slice(0, MAX_CHOICES).map((name) => <button key={name} type="button" className="ghost" onClick={() => answer(name)}>{name}</button>)}
          {view.choices.length === 0 && <span className="voice-sub">No projects yet. Add one in Workspace.</span>}
        </div>
      )}
      {error && <span className="voice-sub voice-error">{error}</span>}
      {(phase === "ready" || phase === "done" || phase === "failed") && (
        <div className="voice-actions">
          {confirming && !unknown && <button type="button" className="primary" onClick={() => answer(null)}>Start</button>}
          <button type="button" className="ghost" onClick={dismiss}>{confirming ? "Cancel" : "Dismiss"}</button>
        </div>
      )}
    </div>
  );
}
