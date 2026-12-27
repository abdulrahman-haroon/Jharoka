import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getSettings, openMicrophoneSettings, voiceFollow, voiceFollowClear, voiceFollowOpen, voiceFollowAllowAll, voiceFollowDecide, type Follow, voiceClear, voiceHold, voiceConfirm, voiceOverlayHeight, voicePick, voiceState, voicePics, voicePause, voiceSubmitText, voiceCompose, voiceSticky, voiceSession, voiceNewSession, voiceKeep, voiceFocusable, voiceChat, voiceChatExtra, workspaceProjects, type Pic, type VoiceSession, type VoiceView } from "./api";
import { describeIntent, intentQuestion } from "./components/VoiceCard";
import { AlertIcon, CheckIcon, CloseIcon, MicIcon, MessageIcon } from "./components/Icons";
import { VoicePics } from "./components/VoicePics";
import { useSharedDraft } from "./features/draft";
import { Level, hotkeyLabel } from "./features/voice";
import { Logo } from "./components/Logo";
import "./carbon-float.css";

const THREAD_MAX = 4;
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
  const [message, setMessage] = useSharedDraft();
  const [dictating, setDictating] = useState(false);
  const [thread, setThread] = useState<{ you: string; result: string }[]>([]);
  const [session, setSession] = useState<VoiceSession | null>(null);
  const [chatPick, setChatPick] = useState("");
  const [extra, setExtra] = useState<string[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const replied = useRef("");
  const engaged = useRef(false);
  const dismissed = useRef(false);
  const content = useRef(false);
  const noted = useRef(-1);
  const root = useRef<HTMLDivElement>(null);
  const sent = useRef(0);
  const editAfter = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  content.current = message.trim() !== "" || pics.length > 0;
  const chatProject = chatPick === "-" ? null : chatPick || session?.project || null;
  const composerOpen = !follow && (!view || view.phase === "idle") && engaged.current;
  const phase = view?.phase ?? "idle";
  const seq = view?.seq ?? 0;
  const confirming = phase === "ready" && !!view?.confirm;
  const unknown = view?.intent?.kind === "unknown";

  useEffect(() => { getSettings().then((s) => setTalk(`${s.voice.mode === "toggle" ? "Press" : "Hold"} ${hotkeyLabel(s.voice.hotkey)}`)).catch(() => {}); }, [phase]);

  useEffect(() => {
    const tick = () => { voiceState().then(setView).catch(() => {}); voiceFollow().then(setFollow).catch(() => {}); voicePics().then(setPics).catch(() => {}); if (content.current && !dismissed.current) engaged.current = true; voiceKeep(!dismissed.current).catch(() => {}); };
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
    if (phase !== "idle" && view && !view.quiet) { engaged.current = true; dismissed.current = false; }
    if (phase === "idle" && !follow && !engaged.current) hide();
  }, [phase, seq, !!follow]);

  useEffect(() => {
    if (follow) engaged.current = true;
  }, [!!follow]);

  useEffect(() => {
    const load = () => voiceSession().then(setSession).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { voiceSticky(!!session).catch(() => {}); }, [!!session]);
  useEffect(() => { dismissed.current = false; }, [message, pics.length]);
  useEffect(() => { workspaceProjects().then((p) => setNames(p.map((x) => x.name))).catch(() => {}); }, [!!session]);
  useEffect(() => { voiceChat(chatProject).catch(() => {}); }, [chatProject]);
  useEffect(() => { voiceChatExtra(extra).catch(() => {}); }, [extra.join("|")]);
  useEffect(() => {
    if (follow?.state === "done" && follow.reply && replied.current !== `${follow.task}${follow.reply.length}`) {
      replied.current = `${follow.task}${follow.reply.length}`;
      setThread((t) => [...t, { you: "", result: `${follow.project}: ${follow.reply}` }].slice(-THREAD_MAX));
    }
  }, [follow?.state, follow?.task, follow?.reply]);
  useEffect(() => { voiceFocusable(composerOpen || draft !== null).catch(() => {}); }, [composerOpen, draft !== null]);
  useEffect(() => { voiceCompose(message.trim() !== "" || dictating).catch(() => {}); }, [message.trim() !== "", dictating]);

  useEffect(() => {
    if (!view || view.seq === noted.current) return;
    if (view.phase === "ready" && view.dictate && !view.dictation_target && view.transcript) {
      noted.current = view.seq;
      setMessage((m) => (m.trim() ? `${m.trimEnd()} ${view.transcript}` : view.transcript));
      setDictating(false);
      voiceClear().catch(() => {});
    } else if (view.phase === "done" && view.transcript) {
      noted.current = view.seq;
      setThread((t) => [...t, { you: view.transcript, result: view.outcome }].slice(-THREAD_MAX));
    } else if (view.phase === "failed") {
      setDictating(false);
    }
  }, [view?.seq, view?.phase]);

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

  const back = () => { voiceClear().catch(() => {}); };
  const dismiss = () => { engaged.current = false; dismissed.current = true; voiceClear().catch(() => {}); hide(); };
  const newSession = () => { voiceNewSession().then(() => { setThread([]); setMessage(""); setPics([]); setSession(null); setChatPick(""); setExtra([]); setDictating(false); }).catch((e) => setError(String(e))); };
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
    const stopFollow = () => { engaged.current = false; dismissed.current = true; voiceFollowClear().catch(() => {}); hide(); };
    const decide = (allow: boolean) => { setBusy(true); setError(""); voiceFollowDecide(ask.request_id, allow).catch((e) => setError(String(e))).finally(() => setBusy(false)); };
    return (
      <div className="vcard-root" ref={root}>
        <section className={`vcard sh-glass vcard-follow vcard-f-${follow.state}`} role="status" aria-live="polite">
          <header className="vcard-head">
            <span className="vcard-orb" aria-hidden="true"><Logo size={16} /></span>
            <b>Jharoka</b>
            <span>· {follow.project}</span>
            <span className="vcard-grow" />
            <span>{follow.state === "working" ? "Working" : follow.state === "waiting" ? "Needs you" : follow.state === "done" ? "Finished" : "Stopped"}</span>
            <button type="button" className="vcard-chip" title="Open this chat in Jharoka" onClick={() => voiceFollowOpen().catch((e) => setError(String(e)))}><MessageIcon size={13} />Open chat</button>
            <button type="button" className="vcard-x" onClick={stopFollow} aria-label="Hide this card" title="Hide this card. The task keeps running."><CloseIcon size={12} /></button>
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
          {(follow.state === "done" || follow.state === "error") && (
            <footer className="vcard-foot">
              <span className="vcard-grow" />
              <button type="button" className="vcard-btn vcard-pri" title="Reply or add something in the same conversation" onClick={() => voiceFollowClear().catch(() => {})}>Reply</button>
            </footer>
          )}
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
            <span className="vcard-orb vcard-orb-live" aria-hidden="true"><Logo size={16} /></span>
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
            {view.partial && !view.question && <button type="button" className="vcard-btn" title="Stop listening and move the words into the message box to edit" disabled={busy} onClick={() => { setDictating(true); done(); }}>Edit</button>}
            <button type="button" className="vcard-btn" title="Stop listening and type or paste instead" onClick={back}>Type</button>
            <button type="button" className="vcard-btn" onClick={dismiss}>Cancel</button>
            <button type="button" className="vcard-btn vcard-pri" disabled={busy} onClick={done}>Done</button>
          </footer>
        </section>
      </div>
    );
  }

  if (!follow && (!view || phase === "idle") && engaged.current) {
    const speak = () => { setDictating(true); setError(""); voiceHold(true).catch((e) => { setError(String(e)); setDictating(false); }); };
    const sendMessage = () => {
      const text = message.trim();
      if (!text) return;
      setMessage("");
      setDictating(false);
      voiceSubmitText(text).catch((e) => { setError(String(e)); setMessage(text); });
    };
    return (
      <div className="vcard-root" ref={root}>
        <section className="vcard sh-glass" role="region" aria-label="Message to Jharoka">
          <header className="vcard-head">
            <span className="vcard-orb" aria-hidden="true"><Logo size={16} /></span>
            <b>Jharoka</b>
            <span>· {chatProject ? <>chatting with <b className="vcard-sess">{chatProject}</b></> : "voice commands"}</span>
            <span className="vcard-grow" />
            <button type="button" className="vcard-chip" title="Forget this conversation, its files and what finished, and start over" onClick={newSession}>New session</button>
            <button type="button" className="vcard-x" onClick={dismiss} aria-label="Close"><CloseIcon size={12} /></button>
          </header>
          <div className="vcard-body">
            {thread.length > 0 && (
              <div className="vcard-thread">
                {thread.map((t, i) => <p key={i}>{t.you ? <><b>You:</b> {t.you}<br /></> : <b>Claude · </b>}{t.result}</p>)}
              </div>
            )}
            <div className="vcard-chat">
              <label>Chat with
                <select value={chatPick} onChange={(e) => setChatPick(e.target.value)} aria-label="Project chat to talk to">
                  <option value="">{session ? `Last: ${session.project}` : "Choose a project"}</option>
                  {names.map((n) => <option key={n} value={n}>{n}</option>)}
                  <option value="-">No chat (voice commands)</option>
                </select>
              </label>
              {chatProject && (
                <label>Also read
                  <select value="" onChange={(e) => { if (e.target.value) setExtra((x) => [...new Set([...x, e.target.value])].slice(0, 4)); }} aria-label="Add another project this chat can read">
                    <option value="">+ add project</option>
                    {names.filter((n) => n !== chatProject && !extra.includes(n)).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              {extra.map((n) => <span key={n} className="vpics-chip"><span className="vpics-name">{n}</span><button type="button" className="vpics-x" aria-label={`Stop reading ${n}`} onClick={() => setExtra((x) => x.filter((v) => v !== n))}><CloseIcon size={10} /></button></span>)}
            </div>
            <textarea className="vcard-compose" autoFocus rows={3} value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); } }} placeholder={chatProject ? `Message to the ${chatProject} chat. Click Speak, or press the talk key, to add by voice.` : "Paste or type a message. Click Speak, or press the talk key, to add by voice."} aria-label="Message" />
            <VoicePics pics={pics} onPics={setPics} onError={setError} />
            {error && <p className="vcard-err" role="alert">{error}</p>}
          </div>
          <footer className="vcard-foot">
            <button type="button" className="vcard-btn" onClick={speak}><MicIcon size={11} /> Speak</button>
            <span className="vcard-hint">{talk || "Press the talk key"} to talk</span>
            <button type="button" className="vcard-btn vcard-pri" disabled={!message.trim()} title="Ctrl+Enter" onClick={sendMessage}>Send</button>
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
          <span className="vcard-orb" aria-hidden="true"><Logo size={16} /></span>
          <b>Jharoka</b>
          <span>· {failed ? "couldn't do that" : asking ? "asking you" : phase === "done" ? "done" : "heard you"}</span>
          <span className="vcard-grow" />
          {phase === "ready" && <span>Transcribed on this PC</span>}
          <button type="button" className="vcard-x" onClick={dismiss} aria-label="Close"><CloseIcon size={12} /></button>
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
              {confirming && <VoicePics pics={pics} onPics={setPics} onError={setError} />}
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
        {(confirming || failed || phase === "done") && (
          <footer className="vcard-foot">
            {confirming && <span className="vcard-dim">{view.hold ? `Sending in a moment. ${talk || "Press the talk key"} and say “cancel” to stop.` : unknown && !guessed ? "Pick a project, or say “cancel”" : `${talk || "Press the talk key"}, then say “yes” or “cancel”. Or click Start.`}</span>}
            <span className="vcard-grow" />
            {failed && view.fix.includes("Privacy") && <button type="button" className="vcard-btn" onClick={() => openMicrophoneSettings().catch((e) => setError(String(e)))}>Open microphone settings</button>}
            {!confirming && <button type="button" className="vcard-btn vcard-pri" title="Reply or add something in the same conversation" onClick={back}>Continue</button>}
            <button type="button" className="vcard-btn" onClick={dismiss}>{confirming ? "Cancel" : "Dismiss"}</button>
            {confirming && <button type="button" className="vcard-btn vcard-pri" disabled={busy || (unknown && !pick)} onClick={() => (view.picks.length > 0 ? send() : answer(unknown ? pick : null))}>{ACTION[view.intent?.kind ?? "run"] ?? "Yes"}</button>}
          </footer>
        )}
      </section>
    </div>
  );
}
