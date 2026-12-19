import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getSettings, openMicrophoneSettings, voiceFollow, voiceFollowClear, voiceFollowAllowAll, voiceFollowDecide, type Follow, voiceClear, voiceHold, voiceConfirm, voiceOverlayHeight, voicePick, voiceState, voicePics, voicePause, voiceSubmitText, type Pic, type VoiceView } from "./api";
import { describeIntent, intentQuestion } from "./components/VoiceCard";
import { AlertIcon, CheckIcon, CloseIcon, MicIcon } from "./components/Icons";
import { VoicePics } from "./components/VoicePics";
import { Level, hotkeyLabel } from "./features/voice";

const INFO_MS = 8000;
const CONFIRM_MS = 45000;
const DONE_MS = 20000;
const FIRST_CHIPS = 7;
const MARGIN = 12;

const ACTION: Record<string, string> = { run: "Start", unknown: "Start", open: "Open", open_app: "Open", compare: "Open", stop: "Stop", clone: "Clone", status: "Show" };

const hide = () => getCurrentWindow().hide().catch(() => {});

export default function VoiceOverlay() {
  const [view, setView] = useState<VoiceView | null>(null);
  const [since, setSince] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [other, setOther] = useState(false);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [talk, setTalk] = useState("");
  const [follow, setFollow] = useState<Follow | null>(null);
  const [pics, setPics] = useState<Pic[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const sent = useRef(0);
  const editAfter = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const phase = view?.phase ?? "idle";
  const seq = view?.seq ?? 0;
  const confirming = phase === "ready" && !!view?.confirm;
  const unknown = view?.intent?.kind === "unknown";

  useEffect(() => { getSettings().then((s) => setTalk(`${s.voice.mode === "toggle" ? "Press" : "Hold"} ${hotkeyLabel(s.voice.hotkey)}`)).catch(() => {}); }, [phase]);

  useEffect(() => {
    const tick = () => { voiceState().then(setView).catch(() => {}); voiceFollow().then(setFollow).catch(() => {}); voicePics().then(setPics).catch(() => {}); };
    tick();
    const t = setInterval(tick, 120);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { setError(""); setPick(view?.suggest || null); setMore(false); setOther(false); setBusy(false); setDraft(null); setChoice(view?.picks[0]?.id ?? ""); }, [seq, phase]);

  useEffect(() => { if (phase === "listening" && body.current) body.current.scrollTop = body.current.scrollHeight; }, [view?.partial, phase]);

  useEffect(() => {
    if (!editAfter.current) return;
    if (phase === "ready" && confirming && view) { editAfter.current = false; voicePause().catch(() => {}); setDraft(view.transcript); }
    else if (phase === "ready" || phase === "failed" || phase === "idle") editAfter.current = false;
  }, [phase, seq, confirming]);

  useEffect(() => {
    if (phase === "working") setSince(Date.now());
    if (phase === "idle") { if (!follow) hide(); return; }
    if (phase === "failed" || phase === "listening" || phase === "working") return;
    if (follow || draft !== null) return;
    const t = setTimeout(() => {
      if (confirming) voiceClear().catch(() => {});
      hide();
    }, confirming ? CONFIRM_MS : INFO_MS);
    return () => clearTimeout(t);
  }, [phase, seq, confirming, !!follow, draft !== null]);

  useEffect(() => {
    if (follow?.state !== "done") return;
    const t = setTimeout(() => { voiceFollowClear().catch(() => {}); hide(); }, DONE_MS);
    return () => clearTimeout(t);
  }, [follow?.state, follow?.task]);

  useEffect(() => {
    if (phase !== "working") return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const report = () => {
      const height = Math.max(100, Math.min(620, Math.ceil(el.getBoundingClientRect().height) + MARGIN * 2));
      if (height !== sent.current) {
        sent.current = height;
        voiceOverlayHeight(height).catch(() => {});
      }
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  });

  const dismiss = () => { voiceClear().catch(() => {}); hide(); };
  const send = () => {
    setBusy(true);
    setError("");
    voicePick(choice).catch((e) => { setError(String(e)); setBusy(false); });
  };
  const answer = (project: string | null) => {
    setBusy(true);
    setError("");
    voiceConfirm(project).catch((e) => { setError(String(e)); setBusy(false); });
  };

  if (follow && (!view || phase === "idle" || phase === "done")) {
    const ask = follow.asks[0];
    const stopFollow = () => { voiceFollowClear().catch(() => {}); hide(); };
    const decide = (allow: boolean) => { setBusy(true); setError(""); voiceFollowDecide(ask.request_id, allow).catch((e) => setError(String(e))).finally(() => setBusy(false)); };
    return (
      <div className="vcard-root" ref={root}>
        <section className="vcard sh-glass vcard-follow" role="status" aria-live="polite">
          <header className="vcard-head">
            <span className="vcard-orb" aria-hidden="true" />
            <b>Jharoka</b>
            <span>· {follow.project}</span>
            <span className="vcard-grow" />
            <span>{follow.state === "working" ? "Working" : follow.state === "waiting" ? "Needs you" : follow.state === "done" ? "Finished" : "Stopped"}</span>
            <button type="button" className="vcard-x" onClick={stopFollow} aria-label="Hide"><CloseIcon size={12} /></button>
          </header>
          <div className="vcard-body">
            {follow.state === "working" && <p className="vcard-line"><span className="vcard-spin" aria-hidden="true" />{follow.line}</p>}
            {follow.state === "waiting" && ask && (
              <>
                <p className="vcard-line"><b>{ask.question ? "Claude has a question" : ask.summary}</b></p>
                {!ask.question && <pre className="vcard-cmd">{ask.detail}</pre>}
                {ask.question && <p className="vcard-dim">Open Jharoka to answer it, or say one of the options.</p>}
              </>
            )}
            {follow.state === "done" && <p className="vcard-line"><span className="vcard-ok" aria-hidden="true"><CheckIcon size={12} /></span>{follow.reply || follow.line}</p>}
            {follow.state === "error" && <p className="vcard-line"><span className="vcard-bad" aria-hidden="true"><AlertIcon size={12} /></span>{follow.line}</p>}
            {error && <p className="vcard-err" role="alert">{error}</p>}
          </div>
          {follow.state === "waiting" && ask && !ask.question && (
            <footer className="vcard-foot">
              <span className="vcard-dim">{ask.voice_ok ? `${talk || "Press the talk key"}, then say “allow” or “deny”.` : "This one is risky, so it needs a click."}</span>
              <span className="vcard-grow" />
              <button type="button" className="vcard-btn" disabled={busy} onClick={() => decide(false)}>Deny</button>
              <button type="button" className="vcard-btn" disabled={busy} title="Stops asking for this chat. Anything that can delete or overwrite files will still ask." onClick={() => { setBusy(true); setError(""); voiceFollowAllowAll().catch((e) => setError(String(e))).finally(() => setBusy(false)); }}>Allow all</button>
              <button type="button" className="vcard-btn vcard-pri" disabled={busy} onClick={() => decide(true)}>Allow once</button>
            </footer>
          )}
        </section>
      </div>
    );
  }

  if (view && phase === "listening" && !view.quiet) {
    const done = () => { setBusy(true); voiceHold(true).then(() => voiceHold(false)).catch((e) => setError(String(e))); };
    return (
      <div className="vcard-root" ref={root}>
        <section className="vcard sh-glass vcard-asking" role="status" aria-live="polite">
          <header className="vcard-head">
            <span className="vcard-orb vcard-orb-live" aria-hidden="true" />
            <b>Jharoka</b>
            <span>· {view.question ? "asking you" : "listening"}</span>
          </header>
          <div className="vcard-body" ref={body}>
            {view.question && <p className="vcard-line">{view.question}</p>}
            <p className={view.partial ? "vcard-quote" : "vcard-dim"}>{view.partial ? `“${view.partial}”` : view.question ? "Say your answer, then click Done." : "Go ahead, I'm listening. Click Done when you have finished."}</p>
            <VoicePics pics={pics} onPics={setPics} onError={setError} compact />
            {error && <p className="vcard-err" role="alert">{error}</p>}
          </div>
          <footer className="vcard-foot">
            <span className="vcard-mic vcard-mic-live" aria-hidden="true"><MicIcon size={11} /></span>
            <Level level={view.level} bars={6} className="vcard-wave" />
            <span className="vcard-grow" />
            {view.partial && !view.question && <button type="button" className="vcard-btn" title="Stop listening and correct the words" disabled={busy} onClick={() => { editAfter.current = true; done(); }}>Stop and edit</button>}
            <button type="button" className="vcard-btn" onClick={() => voiceClear().catch(() => {})}>Cancel</button>
            <button type="button" className="vcard-btn vcard-pri" disabled={busy} onClick={done}>Done</button>
          </footer>
        </section>
      </div>
    );
  }

  if (!view || phase === "idle" || ((phase === "listening" || phase === "working") && view.quiet) || (phase === "ready" && view.dictate)) return <div className="vcard-root vcard-empty" ref={root} />;

  if (phase === "listening" || phase === "working") {
    return (
      <div className="vcard-root" ref={root}>
        <div className="vcard-pill" role="status" aria-live="polite">
          {phase === "listening" ? (
            <>
              <span className="vcard-mic" aria-hidden="true"><MicIcon size={11} /></span>
              <b>Mic on</b>
              <Level level={view.level} bars={6} className="vcard-wave" />
              <span>{view.toggle ? "press the talk key again to stop" : "let go of the key when you are done"}</span>
            </>
          ) : (
            <>
              <span className="vcard-spin" aria-hidden="true" />
              <b>{view.busy || "Understanding"}</b>
              <span>{Math.max(0, Math.round((now - since) / 1000))} s</span>
            </>
          )}
        </div>
      </div>
    );
  }

  const q = intentQuestion(view.intent, view.suggest);
  const chips = more ? view.choices : view.choices.slice(0, FIRST_CHIPS);
  const guessed = unknown && !!view.suggest && !other;
  const failed = phase === "failed";
  const asking = phase === "done" && view.outcome.trim().endsWith("?");

  return (
    <div className="vcard-root" ref={root}>
      <section className={`vcard sh-glass vcard-${phase}`} role={failed ? "alert" : "status"} aria-live="polite">
        <header className="vcard-head">
          <span className="vcard-orb" aria-hidden="true" />
          <b>Jharoka</b>
          <span>· {failed ? "couldn't do that" : asking ? "asking you" : phase === "done" ? "done" : "heard you"}</span>
          <span className="vcard-grow" />
          {phase === "ready" && <span>Transcribed on this PC</span>}
          {!confirming && <button type="button" className="vcard-x" onClick={dismiss} aria-label="Dismiss"><CloseIcon size={12} /></button>}
        </header>
        <div className="vcard-body">
          {phase === "ready" && (
            <>
              {draft === null ? (
                <>
                  <p className="vcard-quote">“{view.transcript}”</p>
                  {confirming && <button type="button" className="vcard-edit" onClick={() => { voicePause().catch(() => {}); setDraft(view.transcript); }}>Edit the words</button>}
                </>
              ) : (
                <div className="vcard-editbox">
                  <textarea autoFocus rows={Math.min(8, Math.max(2, Math.ceil(draft.length / 48)))} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Correct what I heard" />
                  <div className="vcard-editbtns">
                    <button type="button" className="vcard-btn" onClick={() => setDraft(null)}>Keep as heard</button>
                    <button type="button" className="vcard-btn vcard-pri" disabled={!draft.trim()} onClick={() => { const t = draft; setDraft(null); voiceSubmitText(t).catch((e) => setError(String(e))); }}>Use this</button>
                  </div>
                </div>
              )}
              <p className="vcard-ask">
                {confirming ? <>{q.before}<b>{q.bold}</b>{q.after}</> : describeIntent(view.intent)}
              </p>
              {view.note && <p className="vcard-dim vcard-note">{view.note}</p>}
              {confirming && view.picks.length > 0 && (
                <div className="vcard-picks" role="radiogroup" aria-label="Chat for this task">
                  <p className="vcard-dim">Start a new chat, or continue one of these? I recommend the first.</p>
                  {view.picks.map((p, i) => (
                    <button key={p.id} type="button" role="radio" aria-checked={choice === p.id} className={`vcard-pick ${choice === p.id ? "vcard-pick-on" : ""}`} onClick={() => setChoice(p.id)}>
                      <span className="vcard-pick-title">{p.label}{i === 0 && <i className="vcard-rec">Recommended</i>}</span>
                      <span className="vcard-dim">{p.detail}</span>
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={choice === "new"} className={`vcard-pick ${choice === "new" ? "vcard-pick-on" : ""}`} onClick={() => setChoice("new")}>
                    <span className="vcard-pick-title">New chat</span>
                  </button>
                </div>
              )}
              {confirming && <VoicePics pics={pics} onPics={setPics} onError={setError} />}
              {guessed && confirming && <button type="button" className="vcard-chip vcard-chip-more" onClick={() => setOther(true)}>Another project…</button>}
              {confirming && unknown && !guessed && (
                <div className="vcard-chips" role="radiogroup" aria-label="Project for this task">
                  {chips.map((name) => (
                    <button key={name} type="button" role="radio" aria-checked={pick === name} className={`vcard-chip ${pick === name ? "vcard-chip-on" : ""}`} onClick={() => setPick(name)}>{name}</button>
                  ))}
                  {!more && view.choices.length > FIRST_CHIPS && <button type="button" className="vcard-chip vcard-chip-more" onClick={() => setMore(true)}>{view.choices.length - FIRST_CHIPS} more…</button>}
                  {view.choices.length === 0 && <span className="vcard-dim">No projects yet. Add one in Jharoka first.</span>}
                </div>
              )}
            </>
          )}
          {phase === "done" && <p className="vcard-line">{!asking && <span className="vcard-ok" aria-hidden="true"><CheckIcon size={12} /></span>}{view.outcome}</p>}
          {failed && (
            <>
              <p className="vcard-line"><span className="vcard-bad" aria-hidden="true"><AlertIcon size={12} /></span>{view.error}</p>
              {view.fix && <p className="vcard-fix">{view.fix}</p>}
            </>
          )}
          {error && <p className="vcard-err" role="alert">{error}</p>}
        </div>
        {(confirming || failed) && (
          <footer className="vcard-foot">
            {confirming && <span className="vcard-dim">{view.hold ? `Sending in a moment. ${talk || "Press the talk key"} and say “cancel” to stop.` : unknown && !guessed ? "Pick a project, or say “cancel”" : `${talk || "Press the talk key"}, then say “yes” or “cancel”. Or click Start.`}</span>}
            <span className="vcard-grow" />
            {failed && view.fix.includes("Privacy") && <button type="button" className="vcard-btn" onClick={() => openMicrophoneSettings().catch((e) => setError(String(e)))}>Open microphone settings</button>}
            <button type="button" className="vcard-btn" onClick={dismiss}>{confirming ? "Cancel" : "Dismiss"}</button>
            {confirming && <button type="button" className="vcard-btn vcard-pri" disabled={busy || (unknown && !pick)} onClick={() => (view.picks.length > 0 ? send() : answer(unknown ? pick : null))}>{ACTION[view.intent?.kind ?? "run"] ?? "Yes"}</button>}
          </footer>
        )}
      </section>
    </div>
  );
}
