import { useCallback, useEffect, useRef, useState } from "react";
import { voiceDraft, voiceSetDraft } from "../api";

/// The message for a spoken task, kept in the backend so the voice card and the Home box show the same text.
export function useSharedDraft() {
  const [text, setLocal] = useState("");
  const latest = useRef("");
  const set = useCallback((next: string | ((previous: string) => string)) => {
    const value = typeof next === "function" ? next(latest.current) : next;
    latest.current = value;
    setLocal(value);
    voiceSetDraft(value).catch(() => {});
  }, []);
  useEffect(() => {
    const pull = (force: boolean) => voiceDraft().then((v) => {
      if (v !== latest.current && (force || !document.hasFocus())) { latest.current = v; setLocal(v); }
    }).catch(() => {});
    pull(true);
    const t = setInterval(() => pull(false), 700);
    const onFocus = () => pull(true);
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, []);
  return [text, set] as const;
}
