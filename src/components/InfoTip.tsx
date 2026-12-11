import { useId, useState } from "react";
import { InfoIcon } from "./Icons";

/** A small (i) that explains something in a sentence or two: on hover, on keyboard focus, or on click. */
export function InfoTip({ label, children, align = "left" }: { label: string; children: React.ReactNode; align?: "left" | "right" }) {
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const id = useId();
  const open = pinned || hover;
  return (
    <span className="infotip" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onBlur={() => setPinned(false)} onKeyDown={(e) => e.key === "Escape" && setPinned(false)}>
      <button type="button" className="infotip-btn" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setPinned(!pinned)}>
        <InfoIcon size={15} />
      </button>
      {open && <span role="tooltip" id={id} className={`infotip-pop infotip-${align}`}>{children}</span>}
    </span>
  );
}
