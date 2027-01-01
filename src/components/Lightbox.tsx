import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "./Icons";
import { Media } from "./Media";

type Shown = { src: string; alt: string; type?: string };

function Lightbox({ src, alt, type = "image/", onClose }: Shown & { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === "Tab" && type.startsWith("image/")) { e.preventDefault(); close.current?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={alt || "Preview"} onClick={onClose}>
      <div className="lb-body" onClick={(e) => e.stopPropagation()}>{type === "text/plain" ? <pre className="lb-text sh-mono" tabIndex={0}>{src}</pre> : <Media src={src} type={type} name={alt} />}</div>
      <button ref={close} type="button" className="lb-close" aria-label="Close" onClick={onClose}><CloseIcon size={16} /></button>
      {alt && <div className="lb-name sh-s">{alt}</div>}
    </div>
  );
}

export function useLightbox(): { open: (src: string, alt: string, type?: string) => void; node: ReactNode } {
  const [shown, setShown] = useState<Shown | null>(null);
  const close = () => { if (shown?.src.startsWith("blob:")) URL.revokeObjectURL(shown.src); setShown(null); };
  return { open: (src, alt, type) => setShown({ src, alt, type }), node: shown ? <Lightbox {...shown} onClose={close} /> : null };
}
