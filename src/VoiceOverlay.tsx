import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { voiceClear, voiceState, type VoiceView } from "./api";
import { describeIntent } from "./components/VoiceCard";
import { MicIcon, SpinIcon } from "./components/Icons";

const BARS = [0.55, 0.8, 1, 0.8, 0.55];
const LINGER_MS = 7000;

export default function VoiceOverlay() {
  const [view, setView] = useState<VoiceView | null>(null);
  const [workingSince, setWorkingSince] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const phase = view?.phase ?? "idle";
  const seq = view?.seq ?? 0;

  useEffect(() => {
    const tick = () => voiceState().then(setView).catch(() => {});
    tick();
    const t = setInterval(tick, 120);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (phase === "working") setWorkingSince(Date.now());
    if (phase === "idle") getCurrentWindow().hide().catch(() => {});
    if (phase === "ready" || phase === "failed") {
      const t = setTimeout(() => getCurrentWindow().hide().catch(() => {}), LINGER_MS);
      return () => clearTimeout(t);
    }
  }, [phase, seq]);

  useEffect(() => {
    if (phase !== "working") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase]);

  if (!view || phase === "idle") return <div className="voice-overlay voice-empty" />;
  const level = Math.sqrt(Math.min(1, view.level * 4));

  return (
    <button type="button" className={`voice-overlay voice-${phase}`} onClick={() => { voiceClear().catch(() => {}); }} aria-live="polite">
      <span className="voice-badge" aria-hidden="true">{phase === "working" ? <SpinIcon size={20} /> : <MicIcon size={20} />}</span>
      <span className="voice-body">
        {phase === "listening" && (
          <>
            <strong>Microphone is on</strong>
            <span className="voice-sub">{view.toggle ? "Speak now. Press the talk key again when you are done." : "Speak now. Let go of the key when you are done."}</span>
          </>
        )}
        {phase === "working" && (
          <>
            <strong>Microphone is off. Understanding you…</strong>
            <span className="voice-sub">{Math.max(0, Math.round((now - workingSince) / 1000))} s so far</span>
          </>
        )}
        {phase === "ready" && (
          <>
            <strong className="voice-heard">“{view.transcript}”</strong>
            <span className="voice-sub">{describeIntent(view.intent)}</span>
          </>
        )}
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
    </button>
  );
}
