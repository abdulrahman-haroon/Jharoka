import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "./Icons";

type Shown = { src: string; alt: string };

function Lightbox({ src, alt, onClose }: Shown & { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab") { e.preventDefault(); close.current?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={alt || "Image"} onClick={onClose}>
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} />
      <button ref={close} type="button" className="lb-close" aria-label="Close the image" onClick={onClose}><CloseIcon size={16} /></button>
      {alt && <div className="lb-name sh-s">{alt}</div>}
    </div>
  );
}

export function useLightbox(): { open: (src: string, alt: string) => void; node: ReactNode } {
  const [shown, setShown] = useState<Shown | null>(null);
  return { open: (src, alt) => setShown({ src, alt }), node: shown ? <Lightbox {...shown} onClose={() => setShown(null)} /> : null };
}
