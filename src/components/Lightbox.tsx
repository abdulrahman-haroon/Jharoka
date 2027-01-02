import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronIcon, CloseIcon } from "./Icons";
import { Media } from "./Media";

type Picture = { src: string; name: string };
type Shown = { src: string; alt: string; type?: string; set?: Picture[] };
export type Open = (src: string, alt: string, type?: string, set?: Picture[]) => void;

function Lightbox({ src: first, alt: firstAlt, type = "image/", set = [], onClose }: Shown & { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState(() => set.findIndex((p) => p.src === first));
  const many = set.length > 1 && at >= 0;
  const src = many ? set[at].src : first;
  const alt = many ? set[at].name : firstAlt;
  const move = (by: number) => setAt((i) => (i + by + set.length) % set.length);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (many && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); e.stopPropagation(); move(e.key === "ArrowLeft" ? -1 : 1); }
      if (e.key === "Tab" && type.startsWith("image/")) { e.preventDefault(); close.current?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={alt || "Preview"} onClick={onClose}>
      <div className="lb-body" onClick={(e) => e.stopPropagation()}>{type === "text/plain" ? <pre className="lb-text sh-mono" tabIndex={0}>{src}</pre> : <Media src={src} type={type} name={alt} />}</div>
      <button ref={close} type="button" className="lb-close" aria-label="Close" onClick={onClose}><CloseIcon size={16} /></button>
      {many && ([-1, 1] as const).map((by) => (
        <button key={by} type="button" className={`lb-close ${by < 0 ? "lb-prev" : "lb-next"}`} aria-label={by < 0 ? "Previous picture" : "Next picture"} onClick={(e) => { e.stopPropagation(); move(by); }}><ChevronIcon size={16} /></button>
      ))}
      {alt && <div className="lb-name sh-s">{many ? `${at + 1} of ${set.length}` : alt}</div>}
    </div>
  );
}

export function useLightbox(): { open: Open; node: ReactNode } {
  const [shown, setShown] = useState<Shown | null>(null);
  const close = () => { if (shown?.src.startsWith("blob:")) URL.revokeObjectURL(shown.src); setShown(null); };
  return { open: (src, alt, type, set) => setShown({ src, alt, type, set }), node: shown ? <Lightbox {...shown} onClose={close} /> : null };
}
