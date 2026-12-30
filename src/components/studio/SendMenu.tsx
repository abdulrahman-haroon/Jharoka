import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SendIcon, SlidersIcon } from "../Icons";

type Props = { suggest: string; onPlain: () => void; onSetup: () => void; onCancel: () => void };

export function SendMenu({ suggest, onPlain, onSetup, onCancel }: Props) {
  const mark = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties | null>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;

  const host = () => mark.current?.parentElement;
  const anchor = () => host()?.querySelector<HTMLElement>(".ck-composer .ck-tools .sh-pri, .wl-ask-row .sh-pri");
  const back = () => { host()?.querySelector("textarea")?.focus(); cancel.current(); };

  useLayoutEffect(() => {
    const button = anchor();
    const place = () => {
      const r = button?.getBoundingClientRect();
      const height = menu.current?.offsetHeight ?? 0;
      if (!r) return setAt({ left: "50%", top: "40%" });
      const width = Math.min(372, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
      const below = r.bottom + 8 + height <= window.innerHeight - 8;
      setAt({ left, width, top: below ? r.bottom + 8 : Math.max(8, r.top - height - 8) });
    };
    place();
    button?.setAttribute("aria-haspopup", "menu");
    button?.setAttribute("aria-expanded", "true");
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      button?.removeAttribute("aria-haspopup");
      button?.removeAttribute("aria-expanded");
    };
  }, []);

  const placed = at !== null;
  useEffect(() => {
    if (placed) menu.current?.querySelector("button")?.focus();
  }, [placed]);

  useEffect(() => {
    const away = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node)) cancel.current(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) return e.preventDefault();
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      return back();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll("button") ?? [])];
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + 1) % items.length]?.focus();
  };

  return (
    <>
      <span ref={mark} hidden />
      {createPortal(
        <div ref={menu} className="st-send" role="menu" aria-label="How should this be sent?" style={at ?? { opacity: 0 }} onKeyDown={keys}>
          <button type="button" role="menuitem" onClick={onPlain}>
            <SendIcon size={16} />
            <span><b>Send as typed</b><span className="sh-s sh-t2">Only your words</span></span>
            <kbd>Enter</kbd>
          </button>
          <button type="button" role="menuitem" onClick={onSetup}>
            <SlidersIcon size={16} />
            <span><b>Set it up first</b><span className="sh-s sh-t2">{suggest}</span></span>
            <kbd>Enter</kbd>
          </button>
          <p className="sh-s sh-t3"><span><kbd>↑</kbd><kbd>↓</kbd>Choose</span><span><kbd>Esc</kbd>Keep editing</span></p>
        </div>,
        document.querySelector(".shell") ?? document.body,
      )}
    </>
  );
}
