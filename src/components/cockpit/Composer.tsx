import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { voiceClear, voiceHold, voiceDictation, type Attachment } from "../../api";
import { AttachmentList, IMAGE_TYPES, MAX_ATTACHMENTS, useAttachments, useImageDrop } from "../Attachments";
import { ClipIcon, CloseIcon, SendIcon, SpinIcon, StopIcon, VolumeIcon } from "../Icons";
import { dropDraft, useDraft } from "../../features/drafts";
import { imagesFor } from "../../features/sentImages";
import { useLightbox } from "../Lightbox";
import { Level, MicButton, hotkeyLabel, type VoiceInfo } from "../../features/voice";

type Props = {
  placeholder: string;
  canSend: boolean;
  working: boolean;
  commands: string[];
  help?: Record<string, string>;
  voice: VoiceInfo;
  label: string;
  imageKey: string;
  sendLabel?: string;
  autoFocus?: boolean;
  onSend: (text: string, images: Attachment[]) => Promise<unknown>;
  choosing?: boolean;
  onStop?: () => void;
  onReadAloud?: () => void;
  onError: (m: string) => void;
  queued?: { text: string; files: string[] }[];
  onQueue?: (text: string, images: Attachment[]) => Promise<unknown>;
  onSteer?: (text: string, images: Attachment[]) => Promise<unknown>;
  onInterrupt?: () => void;
  onUnqueue?: (index: number) => void;
};

const MAX_HEIGHT = 220;
let voiceOwner: string | null = null;

export function Composer({ placeholder, canSend, working, commands, help, voice, label, imageKey, sendLabel = "Send", choosing: asked, autoFocus, onSend, onStop, onReadAloud, onError, queued, onQueue, onSteer, onInterrupt, onUnqueue }: Props) {
  const [text, setText] = useDraft(imageKey);
  const [busy, setBusy] = useState(false);
  const [menuAt, setMenuAt] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const [asking, setAsking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const attachments = useAttachments();
  const lightbox = useLightbox();
  const drop = useImageDrop(attachments.add);
  const root = useRef<HTMLDivElement>(null);
  const mine = voice.view?.dictation_target === imageKey;
  const phase = mine ? voice.view!.phase : "idle";

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(MAX_HEIGHT, el.scrollHeight)}px`;
  }, [text]);
  useEffect(() => { if (autoFocus) area.current?.focus(); }, [autoFocus]);
  const canQueue = working && !!onQueue;
  const canSteer = working && !!onSteer;
  useEffect(() => {
    const cell = root.current!.closest<HTMLElement>(".grid-cell");
    const scope = cell ?? root.current!;
    const claim = () => {
      voiceOwner = imageKey;
      document.querySelectorAll<HTMLElement>(".grid-cell[data-voice]").forEach((other) => delete other.dataset.voice);
      if (cell) cell.dataset.voice = "";
      voiceDictation(imageKey).catch(() => {});
    };
    if (!cell || !voiceOwner) claim();
    scope.addEventListener("pointerdown", claim, true);
    scope.addEventListener("focusin", claim);
    return () => {
      scope.removeEventListener("pointerdown", claim, true);
      scope.removeEventListener("focusin", claim);
      if (voiceOwner !== imageKey) return;
      voiceOwner = null;
      voiceDictation(null).catch(() => {});
    };
  }, [imageKey]);
  const heard = voice.view;
  const sendNext = useRef(false);
  const [go, setGo] = useState(false);
  useEffect(() => {
    if (heard?.phase === "failed" && heard.dictation_target === imageKey) { sendNext.current = false; onError(heard.error); voiceClear().catch(() => {}); return; }
    if (!heard || heard.phase !== "ready" || !heard.dictate || heard.dictation_target !== imageKey || !heard.transcript) return;
    setText((current) => (current.trim() ? `${current.trimEnd()} ${heard.transcript}` : heard.transcript));
    area.current?.focus();
    voiceClear().catch(() => {});
    if (sendNext.current) { sendNext.current = false; setGo(true); }
  }, [heard?.seq, heard?.phase]);

  const names = [...new Set(commands.map((c) => c.replace(/^\//, "")))];
  const slash = /^\/(\S*)$/.exec(text);
  const matches = slash ? names.filter((c) => c.toLowerCase().includes(slash[1].toLowerCase())).sort((a, b) => Number(!a.toLowerCase().startsWith(slash[1].toLowerCase())) - Number(!b.toLowerCase().startsWith(slash[1].toLowerCase()))).slice(0, 40) : [];
  const menu = !!slash && !menuClosed && matches.length > 0;
  const at = Math.min(menuAt, Math.max(0, matches.length - 1));

  const insert = (cmd: string) => { setText(`/${cmd} `); setMenuClosed(true); area.current?.focus(); };
  const send = (mode: "send" | "queue" | "steer" = canSteer ? "steer" : canQueue ? "queue" : "send") => {
    const words = text.trim();
    if (!words || busy || !(canSend || canQueue || canSteer)) return;
    setAsking(false);
    setBusy(true);
    (mode === "steer" && onSteer ? onSteer(words, attachments.payload) : mode === "queue" && onQueue ? onQueue(words, attachments.payload) : onSend(words, attachments.payload))
      .then(() => { dropDraft(imageKey); setText(""); attachments.clear(); })
      .catch((e) => onError(String(e)))
      .finally(() => setBusy(false));
  };
  const submit = () => {
    if (canSteer && canQueue) setAsking(!!text.trim());
    else send();
  };
  const talking = phase === "listening" || phase === "working";
  const sendSpoken = () => {
    sendNext.current = true;
    if (phase === "listening") voiceHold(true).then(() => voiceHold(false)).catch((e) => onError(String(e)));
  };
  useEffect(() => {
    if (!go) return;
    setGo(false);
    submit();
  }, [go]);
  const choosing = asking && canSteer && canQueue && !!text.trim();
  const dismiss = () => { setAsking(false); area.current?.focus(); };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMenuAt((at + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMenuAt((at - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insert(matches[at]); return; }
      if (e.key === "Escape") { e.preventDefault(); setMenuClosed(true); return; }
    }
    if (e.key === "Escape" && choosing) { e.preventDefault(); setAsking(false); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && canQueue) send("queue");
      else submit();
    }
  };

  return (
    <div ref={root} className={`ck-composer ${drop.over ? "drop-over" : ""}`} {...drop.handlers}>
      {lightbox.node}
      {menu && (
        <ul className="ck-slash sh-glass" role="listbox" id="ck-slash" aria-label="Commands">
          {matches.map((c, i) => (
            <li key={c} role="option" aria-selected={i === at} ref={i === at ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}>
              <button type="button" tabIndex={-1} className={i === at ? "ck-slash-on" : ""} onMouseEnter={() => setMenuAt(i)} onMouseDown={(e) => { e.preventDefault(); insert(c); }}>/{c}{help?.[c] && <span className="ck-slash-help">{help[c]}</span>}</button>
            </li>
          ))}
        </ul>
      )}
      {queued && queued.length > 0 && (
        <ul className="ck-queue" aria-label="Messages waiting to be sent">
          {queued.map((q, i) => (
            <li key={`${i}-${q.text}`}>
              <span className="ck-queue-n sh-t3">{i + 1}</span>
              <span className="ck-queue-text" title={q.text}>{q.text}</span>
              {imagesFor(imageKey, q.text).map((img, n) => <button key={n} type="button" className="attach-open ck-queue-pic" onClick={() => lightbox.open(img.src, img.name)} aria-label={`View ${img.name}`} title="Click to enlarge"><img src={img.src} alt={img.name} /></button>)}
              {q.files.length > 0 && imagesFor(imageKey, q.text).length === 0 && <span className="ck-queue-files sh-s sh-t3" title={q.files.join(", ")}>{q.files.length === 1 ? q.files[0] : `${q.files.length} files`}</span>}
              <button type="button" className="ck-queue-x" aria-label={`Take message ${i + 1} out of the queue`} onClick={() => onUnqueue?.(i)}>×</button>
            </li>
          ))}
          <li className="ck-queue-note sh-s sh-t3">They are sent one by one as soon as the chat is ready.</li>
        </ul>
      )}
      <div className="ck-attach-row"><AttachmentList attachments={attachments} /></div>
      {choosing && (
        <div className="ck-ask" role="alertdialog" aria-label="Claude is still working. Queue this message or steer with it now?" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); dismiss(); } }}>
          <span className="sh-s sh-t2">Still working. Send this when?</span>
          <button type="button" className="sh-btn sh-pri" autoFocus onClick={() => { send("queue"); area.current?.focus(); }} title="Waits until the current work is finished (Ctrl+Enter)">After it finishes</button>
          <button type="button" className="sh-btn" onClick={() => { send("steer"); area.current?.focus(); }} title="Changes what it is doing right now">Now, to redirect it</button>
          <button type="button" className="sh-icon-btn" aria-label="Keep editing" title="Keep editing (Esc)" onClick={dismiss}><CloseIcon size={12} /></button>
        </div>
      )}
      <textarea
        ref={area}
        rows={1}
        value={text}
       
        onChange={(e) => { setText(e.target.value); setMenuClosed(false); setMenuAt(0); }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={label}
        aria-autocomplete={names.length ? "list" : undefined}
        aria-controls={menu ? "ck-slash" : undefined}
        aria-expanded={names.length ? menu : undefined}
        role={names.length ? "combobox" : undefined}
        disabled={busy && !asked}
      />
      {(phase === "listening" || phase === "working") && (
        <div className="ck-live" role="status" aria-live="polite">
          {phase === "working" ? <SpinIcon size={12} /> : <span className="ck-live-dot" aria-hidden="true" />}
          <span ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }} className={`live-words ${voice.view?.partial ? "" : "sh-t3"}`}>{voice.view?.partial ? `“${voice.view.partial}”` : phase === "working" ? "Turning your words into text…" : "Listening, speak now"}</span>
        </div>
      )}
      <div className="ck-tools">
        <MicButton voice={mine ? voice : { ...voice, view: null }} onError={onError} />
        {phase === "listening" ? (
          <span className="ck-listen"><Level level={voice.view?.level ?? 0} bars={8} /><span className="sh-accent-t sh-s">Listening</span>{voice.settings?.mode === "toggle" && <span className="sh-s sh-t3">press {hotkeyLabel(voice.settings.hotkey)} to stop</span>}</span>
        ) : (
          <span className="sh-s sh-t3 ck-hint">{names.length ? "Type / for commands · " : ""}Shift+Enter for a new line</span>
        )}
        <span className="sh-grow" />
        {onReadAloud && <button type="button" className="sh-icon-btn" onClick={onReadAloud} aria-label="Read the last reply aloud" title="Read the last reply aloud"><VolumeIcon size={15} /></button>}
        <button type="button" className="sh-icon-btn" disabled={busy || attachments.items.length >= MAX_ATTACHMENTS} onClick={() => file.current?.click()} aria-label="Attach pictures" title="Attach pictures"><ClipIcon size={15} /></button>
        <input ref={file} type="file" accept={IMAGE_TYPES} multiple hidden onChange={(e) => { void attachments.add([...(e.target.files ?? [])]); e.target.value = ""; }} />
        {working && (onInterrupt ?? onStop) && <button type="button" className="sh-btn" onClick={onInterrupt ?? onStop} title={onInterrupt ? "Stops what it is doing now. The chat stays open." : "Ends the chat's process. You can continue the conversation later from the list."}><StopIcon size={12} />Stop</button>}
        {(!working || !onStop || canQueue || canSteer) && <button type="button" className="sh-btn sh-pri" disabled={busy || !(canSend || canQueue || canSteer) || (!text.trim() && !talking)} onClick={talking ? sendSpoken : submit}><SendIcon size={13} />{busy && !asked ? "Sending…" : canSteer ? "Send" : canQueue ? "Queue" : sendLabel}</button>}
      </div>
    </div>
  );
}
