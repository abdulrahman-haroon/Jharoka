import { useLayoutEffect, useState, type RefObject } from "react";

function clipOf(el: HTMLElement) {
  let node = el.parentElement;
  while (node && node !== document.body && getComputedStyle(node).overflowX === "visible") node = node.parentElement;
  const r = node && node !== document.body ? node.getBoundingClientRect() : null;
  return {
    top: Math.max(0, r?.top ?? 0),
    left: Math.max(0, r?.left ?? 0),
    right: Math.min(window.innerWidth, r?.right ?? window.innerWidth),
    bottom: Math.min(window.innerHeight, r?.bottom ?? window.innerHeight),
  };
}

/** Opens a popup on the side with more room and keeps it inside its scrolling container (it then scrolls). */
export function usePopSide(open: boolean, box: RefObject<HTMLElement | null>, preferUp: boolean) {
  const [side, setSide] = useState({ up: preferUp, maxHeight: 520, width: 340, left: 0 });
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const clip = clipOf(box.current);
    const above = r.top - clip.top - 16, below = clip.bottom - r.bottom - 16;
    const up = preferUp ? above >= Math.min(below, 360) : below < Math.min(above, 360);
    const width = Math.min(340, clip.right - clip.left - 16);
    const left = Math.max(clip.left + 8 - r.left, Math.min(0, clip.right - 8 - width - r.left));
    setSide({ up, maxHeight: Math.max(220, Math.min(560, up ? above : below)), width, left });
  }, [open, box, preferUp]);
  return side;
}
