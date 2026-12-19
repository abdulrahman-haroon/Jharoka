import { useEffect, useState } from "react";
import { ttsInstall, ttsRemove, ttsStatus, ttsStop, ttsTest, ttsVoices, type SpeakSettings, type TtsStatus } from "../api";

type Props = { speak: SpeakSettings; save: (s: SpeakSettings) => Promise<void> };

const ENGINES = [
  ["piper", "Natural voice", "A soft, human-sounding voice that runs on this PC. One download."],
  ["windows", "Windows voices", "The voices already installed in Windows. Nothing to download."],
] as const;

const PIPER = [["amy", "Amy", "American woman"], ["ryan", "Ryan", "American man"], ["jenny", "Jenny", "Irish-English woman"], ["alba", "Alba", "Scottish woman"], ["alan", "Alan", "British man"], ["northern", "Northern", "Northern English man"]] as const;

const megabytes = (n: number) => `${Math.round(n / 1_048_576)} MB`;

export function SpeakCard({ speak: s, save }: Props) {
  const [voices, setVoices] = useState<string[]>([]);
  const [tts, setTts] = useState<TtsStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { ttsVoices().then(setVoices).catch(() => {}); }, []);
  useEffect(() => {
    if (s.engine !== "piper") return;
    let live = true;
    const tick = () => ttsStatus().then((t) => live && setTts(t)).catch(() => {});
    tick();
    const t = setInterval(tick, 1000);
    return () => { live = false; clearInterval(t); };
  }, [s.engine]);
  const update = (patch: Partial<SpeakSettings>) => {
    setError("");
    save({ ...s, ...patch }).catch((e) => setError(String(e)));
  };

  const installing = tts?.installing ?? null;
  const voice = tts?.voices.find((v) => v.id === s.piper_voice);
  const ready = !!tts?.engine && !!voice?.installed;
  const anyInstalled = !!tts && (tts.engine || tts.voices.some((v) => v.installed));
  const percent = installing && installing.total > 0 ? Math.min(100, Math.round((installing.done / installing.total) * 100)) : 0;
  const unsupported = s.engine === "piper" && tts && !tts.supported;

  return (
    <section className="card voice-card">
      <div className="card-head">
        <h2 className="card-title">Spoken replies</h2>
        <label className="switch">
          <input type="checkbox" role="switch" aria-label="Spoken replies" checked={s.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
          <span aria-hidden="true" />
        </label>
      </div>
      <p className="muted">Jharoka says short lines out loud on this computer. Nothing is sent anywhere, and code is never read aloud.</p>
      {s.enabled && (
        <>
          <div className="voice-row" role="radiogroup" aria-label="Speech engine">
            {ENGINES.map(([id, name, hint]) => (
              <label key={id} className={`agent-card ${s.engine === id ? "agent-card-on" : ""}`}>
                <input type="radio" name="speak-engine" className="sr-only" checked={s.engine === id} onChange={() => update({ engine: id })} />
                <span className="agent-card-name">{name}</span>
                <span className="muted">{hint}</span>
              </label>
            ))}
          </div>

          {s.engine === "piper" && (
            <>
              {unsupported && <p className="callout">The natural voice isn't available on this computer. Windows voices still work.</p>}
              {!unsupported && (
                <>
                  <div className="voice-row" role="radiogroup" aria-label="Natural voice">
                    {PIPER.map(([id, name, kind]) => {
                      const v = tts?.voices.find((x) => x.id === id);
                      return (
                        <label key={id} className={`agent-card ${s.piper_voice === id ? "agent-card-on" : ""}`}>
                          <input type="radio" name="piper-voice" className="sr-only" checked={s.piper_voice === id} disabled={!!installing} onChange={() => update({ piper_voice: id })} />
                          <span className="agent-card-name">{v?.label || name}</span>
                          <span className="muted">{kind} · {v?.installed ? "Downloaded" : "Not downloaded"}</span>
                        </label>
                      );
                    })}
                  </div>
                  {installing ? (
                    <div className="voice-progress" role="status">
                      <span>Downloading {installing.what}… {installing.total > 0 && `${megabytes(installing.done)} of ${megabytes(installing.total)}`}</span>
                      <progress max={100} value={percent} />
                    </div>
                  ) : tts && !ready && (
                    <div className="voice-row">
                      <button type="button" className="primary" onClick={() => { setError(""); ttsInstall(s.piper_voice).catch((e) => setError(String(e))); }}>
                        Download {voice?.label || PIPER.find(([id]) => id === s.piper_voice)?.[1]}
                      </button>
                      <span className="field-hint">{tts.engine ? "One time, for this voice." : "One time, about 85 MB with the speech engine."} Checked against a fixed checksum before use.</span>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          <div className="checks">
            <label className="check-row"><input type="checkbox" checked={s.on_needs_you} onChange={(e) => update({ on_needs_you: e.target.checked })} /> When an agent needs you</label>
            <label className="check-row"><input type="checkbox" checked={s.on_done} onChange={(e) => update({ on_done: e.target.checked })} /> When a task finishes</label>
            <label className="check-row"><input type="checkbox" checked={s.replies} onChange={(e) => update({ replies: e.target.checked })} /> Answers to your voice commands</label>
          </div>
          <div className="voice-row">
            {s.engine === "windows" && (
              <>
                <label className="field-label" htmlFor="speak-voice">Voice</label>
                <select id="speak-voice" value={s.voice} onChange={(e) => update({ voice: e.target.value })}>
                  <option value="">Windows default</option>
                  {voices.map((v) => <option key={v}>{v}</option>)}
                </select>
              </>
            )}
            <label className="field-label" htmlFor="speak-rate">Speed</label>
            <input id="speak-rate" type="range" min={-5} max={5} step={1} value={s.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
            <label className="field-label" htmlFor="speak-volume">Volume</label>
            <input id="speak-volume" type="range" min={0} max={100} step={5} value={s.volume} onChange={(e) => update({ volume: Number(e.target.value) })} />
            <button type="button" className="ghost" disabled={s.engine === "piper" && !ready} onClick={() => ttsTest(s).catch((e) => setError(String(e)))}>Try it</button>
            <button type="button" className="link-btn" onClick={() => ttsStop().catch(() => {})}>Stop speaking</button>
          </div>
          {s.engine === "piper" && anyInstalled && !installing && (
            <button type="button" className="link-btn voice-fix" onClick={() => { setError(""); ttsRemove().catch((e) => setError(String(e))); }}>Delete downloaded voice files</button>
          )}
        </>
      )}
      {(error || (s.engine === "piper" && tts?.error)) && <p className="reply-error" role="alert">{error || tts?.error}</p>}
    </section>
  );
}
