import { useLayoutEffect, useState, type RefObject } from "react";

/** Opens a popup on the side with more room and keeps it inside the window (it then scrolls). */
export function usePopSide(open: boolean, box: RefObject<HTMLElement | null>, preferUp: boolean) {
  const [side, setSide] = useState({ up: preferUp, maxHeight: 520 });
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const above = r.top - 16, below = window.innerHeight - r.bottom - 16;
    const up = preferUp ? above >= Math.min(below, 360) : below < Math.min(above, 360);
    setSide({ up, maxHeight: Math.max(220, Math.min(560, up ? above : below)) });
  }, [open, box, preferUp]);
  return side;
}
