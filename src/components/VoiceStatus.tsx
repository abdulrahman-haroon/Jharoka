import { voiceClear, voiceConfirm, voicePick } from "../api";
import { Level, hotkeyLabel, type VoiceInfo } from "../features/voice";
import { CheckIcon, SpinIcon } from "./Icons";
import { intentQuestion } from "./VoiceCard";

/** What voice input is doing right now, and the question it asks before it acts. */
export function VoiceStatus({ voice, onError }: { voice: VoiceInfo; onError: (message: string) => void }) {
  const { view, settings } = voice;
  const phase = view?.phase ?? "idle";
  const confirming = phase === "ready" && !!view?.confirm;
  const hotkey = settings?.enabled ? hotkeyLabel(settings.hotkey) : "";
  const toggles = settings?.mode === "toggle";
  const question = intentQuestion(view?.intent ?? null, view?.suggest ?? "");
  const unknown = view?.intent?.kind === "unknown";
  const pick = (id: string) => voicePick(id).catch((e) => onError(String(e)));
  const cancel = <button type="button" className="sh-btn" onClick={() => voiceClear().catch(() => {})}>Cancel</button>;
  return (
    <div className="orbit-voice" role="status" aria-live="polite">
      {phase === "listening" && (
        <>
          <Level level={view?.level ?? 0} bars={13} />
          <span className="sh-accent-t">Listening</span>
          {view?.partial ? <span ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }} className="sh-t2 live-words">“{view.partial}”</span> : <span className="sh-s sh-t3">{toggles ? `press ${hotkey} again to stop` : "let go when you are done"}</span>}
        </>
      )}
      {phase === "working" && <><SpinIcon size={12} /><span ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }} className="sh-t2 live-words">{view?.partial ? `“${view.partial}”` : view?.busy || "Understanding…"}</span></>}
      {phase === "ready" && view && (
        <span className="orbit-heard">
          <span className="orbit-quote-l">“{view.transcript}”</span>
          {confirming && view.picks.length > 0 && (
            <span className="orbit-confirm">
              <span className="sh-t2">Continue a chat, or start a new one?</span>
              {view.picks.map((p, i) => <button key={p.id} type="button" className={`sh-btn ${i === 0 ? "sh-pri" : ""}`} title={p.detail} onClick={() => pick(p.id)}>{i === 0 ? `${p.label} (recommended)` : p.label}</button>)}
              <button type="button" className="sh-btn" onClick={() => pick("new")}>New chat</button>
              {cancel}
            </span>
          )}
          {confirming && view.picks.length === 0 && (
            <span className="orbit-confirm">
              <span className="sh-t2">{question.before}<b>{question.bold}</b>{question.after}</span>
              {(!unknown || !!view.suggest) && <button type="button" className="sh-btn sh-pri" onClick={() => voiceConfirm(unknown ? view.suggest : null).catch((e) => onError(String(e)))}>Send</button>}
              {cancel}
            </span>
          )}
        </span>
      )}
      {phase === "done" && view && <><CheckIcon size={12} /><span className="sh-t2">{view.outcome}</span></>}
      {phase === "failed" && view && <span className="sh-error-t">{view.error}</span>}
      {phase === "idle" && <span className="sh-s sh-t3">{hotkey ? `${toggles ? "Press" : "Hold"} ${hotkey} anywhere and speak, or type below` : "Type what you want, or turn on voice in Settings"}</span>}
    </div>
  );
}
