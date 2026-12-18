import { useEffect, useRef, useState } from "react";
import { voiceHold, voiceState, type VoiceSettings, type VoiceView } from "../api";
import { MicIcon } from "../components/Icons";

export type VoiceInfo = { view: VoiceView | null; settings: VoiceSettings | null };

export function useVoiceView() {
  const [view, setView] = useState<VoiceView | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let busy = false;
      try {
        const next = await voiceState();
        busy = next.phase === "listening" || next.phase === "working";
        if (alive) setView(next);
      } catch {
        busy = false;
      }
      if (alive) timer = setTimeout(tick, busy ? 120 : 600);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, []);
  return view;
}

export const hotkeyLabel = (hotkey: string) => hotkey.split("+").join(" + ");

type MicProps = { voice: VoiceInfo; onError: (message: string) => void; className?: string; size?: number; label?: boolean };

export function MicButton({ voice, onError, className = "", size = 14, label = false }: MicProps) {
  const held = useRef(false);
  const enabled = !!voice.settings?.enabled;
  const toggle = voice.settings?.mode === "toggle";
  const listening = voice.view?.phase === "listening";
  const press = (down: boolean) => {
    if (held.current === down) return;
    held.current = down;
    voiceHold(down).catch((e) => { if (down) onError(String(e)); });
  };
  const title = !enabled ? "Turn on voice input in Settings to talk" : toggle ? (listening ? "Stop listening" : "Start talking") : "Hold to talk";
  const handlers = toggle
    ? { onClick: () => voiceHold(true).catch((e) => onError(String(e))) }
    : {
        onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); press(true); },
        onPointerUp: () => press(false),
        onPointerCancel: () => press(false),
        onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); press(true); } },
        onKeyUp: (e: React.KeyboardEvent) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); press(false); } },
        onBlur: () => press(false),
      };
  return (
    <button
      type="button"
      className={`sh-mic ${listening ? "sh-mic-on" : ""} ${className}`}
      disabled={!enabled}
      title={title}
      aria-label={title}
      aria-pressed={toggle ? listening : undefined}
      {...handlers}
    >
      <MicIcon size={size} />
      {label && <span>{listening ? "Listening" : toggle ? "Talk" : "Hold to talk"}</span>}
    </button>
  );
}

export function Level({ level, bars = 9, className = "" }: { level: number; bars?: number; className?: string }) {
  const shown = Math.sqrt(Math.min(1, Math.max(0, level) * 4));
  return (
    <span className={`sh-wave ${className}`} aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => {
        const weight = 0.45 + 0.55 * Math.sin(((i + 1) / (bars + 1)) * Math.PI);
        return <i key={i} style={{ transform: `scaleY(${0.18 + 0.82 * shown * weight})` }} />;
      })}
    </span>
  );
}
