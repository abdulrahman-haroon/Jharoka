import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { voiceClear, voiceDictation, type Attachment } from "../../api";
import { AttachmentList, IMAGE_TYPES, MAX_ATTACHMENTS, useAttachments, useImageDrop } from "../Attachments";
import { SpinIcon, StopIcon, VolumeIcon } from "../Icons";
import { dropDraft, useDraft } from "../../features/drafts";
import { rememberImages } from "../../features/sentImages";
import { Level, MicButton, hotkeyLabel, type VoiceInfo } from "../../features/voice";

type Props = {
  placeholder: string;
  canSend: boolean;
  working: boolean;
  commands: string[];
  voice: VoiceInfo;
  label: string;
  imageKey: string;
  sendLabel?: string;
  autoFocus?: boolean;
  onSend: (text: string, images: Attachment[]) => Promise<unknown>;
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

export function Composer({ placeholder, canSend, working, commands, voice, label, imageKey, sendLabel = "Send", autoFocus, onSend, onStop, onReadAloud, onError, queued, onQueue, onSteer, onInterrupt, onUnqueue }: Props) {
  const [text, setText] = useDraft(imageKey);
  const [busy, setBusy] = useState(false);
  const [menuAt, setMenuAt] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const attachments = useAttachments();
  const drop = useImageDrop(attachments.add);
  const phase = voice.view?.phase ?? "idle";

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
    voiceDictation(imageKey).catch(() => {});
    return () => { voiceDictation(null).catch(() => {}); };
  }, [imageKey]);
  const heard = voice.view;
  useEffect(() => {
    if (heard?.phase === "failed" && heard.dictation_target === imageKey) { onError(heard.error); voiceClear().catch(() => {}); return; }
    if (!heard || heard.phase !== "ready" || !heard.dictate || heard.dictation_target !== imageKey || !heard.transcript) return;
    setText((current) => (current.trim() ? `${current.trimEnd()} ${heard.transcript}` : heard.transcript));
    area.current?.focus();
    voiceClear().catch(() => {});
  }, [heard?.seq, heard?.phase]);

  const names = [...new Set(commands.map((c) => c.replace(/^\//, "")))];
  const slash = /^\/(\S*)$/.exec(text);
  const matches = slash ? names.filter((c) => c.toLowerCase().includes(slash[1].toLowerCase())).sort((a, b) => Number(!a.toLowerCase().startsWith(slash[1].toLowerCase())) - Number(!b.toLowerCase().startsWith(slash[1].toLowerCase()))).slice(0, 8) : [];
  const menu = !!slash && !menuClosed && matches.length > 0;
  const at = Math.min(menuAt, Math.max(0, matches.length - 1));

  const insert = (cmd: string) => { setText(`/${cmd} `); setMenuClosed(true); area.current?.focus(); };
  const send = (mode: "send" | "queue" | "steer" = canSteer ? "steer" : canQueue ? "queue" : "send") => {
    const words = text.trim();
    if (!words || busy || !(canSend || canQueue || canSteer)) return;
    setBusy(true);
    const previews = attachments.items.map((i) => ({ src: i.preview, name: i.name }));
    (mode === "steer" && onSteer ? onSteer(words, attachments.payload) : mode === "queue" && onQueue ? onQueue(words, attachments.payload) : onSend(words, attachments.payload))
      .then((result) => { rememberImages(typeof result === "string" ? result : imageKey, words, previews); dropDraft(imageKey); setText(""); attachments.clear(); })
      .catch((e) => onError(String(e)))
      .finally(() => setBusy(false));
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMenuAt((at + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMenuAt((at - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insert(matches[at]); return; }
      if (e.key === "Escape") { e.preventDefault(); setMenuClosed(true); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(e.ctrlKey || e.metaKey ? (canQueue ? "queue" : undefined) : undefined); }
  };

  return (
    <div className={`ck-composer ${drop.over ? "drop-over" : ""}`} {...drop.handlers}>
      {menu && (
        <ul className="ck-slash sh-glass" role="listbox" id="ck-slash" aria-label="Commands">
          {matches.map((c, i) => (
            <li key={c} role="option" aria-selected={i === at}>
              <button type="button" tabIndex={-1} className={i === at ? "ck-slash-on" : ""} onMouseEnter={() => setMenuAt(i)} onMouseDown={(e) => { e.preventDefault(); insert(c); }}>/{c}</button>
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
              {q.files.length > 0 && <span className="ck-queue-files sh-s sh-t3" title={q.files.join(", ")}>{q.files.length === 1 ? q.files[0] : `${q.files.length} files`}</span>}
              <button type="button" className="ck-queue-x" aria-label={`Take message ${i + 1} out of the queue`} onClick={() => onUnqueue?.(i)}>×</button>
            </li>
          ))}
          <li className="ck-queue-note sh-s sh-t3">They are sent one by one as soon as the chat is ready.</li>
        </ul>
      )}
      <div className="ck-attach-row"><AttachmentList attachments={attachments} /></div>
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
        disabled={busy}
      />
      {(phase === "listening" || phase === "working") && (
        <div className="ck-live" role="status" aria-live="polite">
          {phase === "working" ? <SpinIcon size={12} /> : <span className="ck-live-dot" aria-hidden="true" />}
          <span className={voice.view?.partial ? "" : "sh-t3"}>{voice.view?.partial ? `“${voice.view.partial}”` : phase === "working" ? "Turning your words into text…" : "Listening, speak now"}</span>
        </div>
      )}
      <div className="ck-tools">
        <MicButton voice={voice} onError={onError} />
        {phase === "listening" ? (
          <span className="ck-listen"><Level level={voice.view?.level ?? 0} bars={8} /><span className="sh-accent-t sh-s">Listening</span>{voice.settings?.mode === "toggle" && <span className="sh-s sh-t3">press {hotkeyLabel(voice.settings.hotkey)} to stop</span>}</span>
        ) : (
          <span className="sh-s sh-t3 ck-hint">{names.length ? "Type / for commands · " : ""}Shift+Enter for a new line</span>
        )}
        <span className="sh-grow" />
        {onReadAloud && <button type="button" className="sh-btn sh-ghost" onClick={onReadAloud} title="Read the last reply aloud"><VolumeIcon size={14} /><span className="ck-hide-s">Read aloud</span></button>}
        <button type="button" className="sh-btn sh-ghost" disabled={busy || attachments.items.length >= MAX_ATTACHMENTS} onClick={() => file.current?.click()}>Attach</button>
        <input ref={file} type="file" accept={IMAGE_TYPES} multiple hidden onChange={(e) => { void attachments.add([...(e.target.files ?? [])]); e.target.value = ""; }} />
        {working && onStop && <button type="button" className="sh-btn sh-ghost" onClick={onStop} title="Ends the chat's process. You can continue the conversation later from the list."><StopIcon size={12} />Stop</button>}
        {working && onInterrupt && <button type="button" className="sh-btn" onClick={onInterrupt} title="Stops what Claude is doing right now but keeps the chat open, so you can give it a new direction.">Interrupt</button>}
        {canQueue && <button type="button" className="sh-btn" disabled={busy || !text.trim()} onClick={() => send("queue")} title="Sends this when Claude has finished what it is doing (Ctrl+Enter).">Queue</button>}
        {(!working || !onStop || canSteer) && <button type="button" className="sh-btn sh-pri" disabled={busy || !(canSend || canQueue || canSteer) || !text.trim()} onClick={() => send()} title={canSteer ? "Gives Claude this message right now, while it works (Enter)." : undefined}>{busy ? "Sending…" : canSteer ? "Steer" : canQueue ? "Queue" : sendLabel}</button>}
      </div>
    </div>
  );
}
