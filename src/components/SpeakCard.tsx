import { useEffect, useState } from "react";
import { ttsStop, ttsTest, ttsVoices, type SpeakSettings } from "../api";

type Props = { speak: SpeakSettings; save: (s: SpeakSettings) => Promise<void> };

export function SpeakCard({ speak: s, save }: Props) {
  const [voices, setVoices] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { ttsVoices().then(setVoices).catch(() => {}); }, []);
  const update = (patch: Partial<SpeakSettings>) => {
    setError("");
    save({ ...s, ...patch }).catch((e) => setError(String(e)));
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Spoken replies</h2>
        <label className="switch">
          <input type="checkbox" role="switch" aria-label="Spoken replies" checked={s.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
          <span aria-hidden="true" />
        </label>
      </div>
      <p className="muted">Jharoka says short lines out loud, using the voices already installed in Windows. Nothing is sent anywhere, and code is never read aloud.</p>
      {s.enabled && (
        <div className="checks">
          <label className="check-row"><input type="checkbox" checked={s.on_needs_you} onChange={(e) => update({ on_needs_you: e.target.checked })} /> When an agent needs you</label>
          <label className="check-row"><input type="checkbox" checked={s.on_done} onChange={(e) => update({ on_done: e.target.checked })} /> When a task finishes</label>
          <label className="check-row"><input type="checkbox" checked={s.replies} onChange={(e) => update({ replies: e.target.checked })} /> Answers to your voice commands</label>
          <div className="voice-row">
            <label className="field-label" htmlFor="speak-voice">Voice</label>
            <select id="speak-voice" value={s.voice} onChange={(e) => update({ voice: e.target.value })}>
              <option value="">Windows default</option>
              {voices.map((v) => <option key={v}>{v}</option>)}
            </select>
            <label className="field-label" htmlFor="speak-rate">Speed</label>
            <input id="speak-rate" type="range" min={-5} max={5} step={1} value={s.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
            <button type="button" className="ghost" onClick={() => ttsTest(s).catch((e) => setError(String(e)))}>Try it</button>
            <button type="button" className="link-btn" onClick={() => ttsStop().catch(() => {})}>Stop speaking</button>
          </div>
        </div>
      )}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </section>
  );
}
