import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { HOME, limit, panBy, zoomAt, type Size, type View } from "../../features/zoom";

const STEP = 1.25;
const WHEEL = 0.0015;
const INTERACTIVE = "button, a, input, [data-no-zoom]";

export function useZoom(ref: RefObject<HTMLDivElement | null>, size: Size) {
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [view, setView] = useState<View>(HOME);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest("[data-no-zoom]")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * WHEEL), at, sizeRef.current));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ref]);

  useEffect(() => setView((v) => limit(v, size)), [size.w, size.h]);

  const center = () => ({ x: sizeRef.current.w / 2, y: sizeRef.current.h / 2 });
  const zoomIn = useCallback(() => setView((v) => zoomAt(v, STEP, center(), sizeRef.current)), []);
  const zoomOut = useCallback(() => setView((v) => zoomAt(v, 1 / STEP, center(), sizeRef.current)), []);
  const reset = useCallback(() => setView(HOME), []);

  const bind = {
    onPointerDown: (e: React.PointerEvent) => {
      if (view.scale <= 1 || e.button !== 0 || (e.target as Element).closest(INTERACTIVE)) return;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      drag.current = { id: d.id, x: e.clientX, y: e.clientY };
      setView((v) => panBy(v, dx, dy, sizeRef.current));
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (drag.current?.id !== e.pointerId) return;
      drag.current = null;
      setDragging(false);
    },
    onDoubleClick: (e: React.MouseEvent) => {
      if (!(e.target as Element).closest(INTERACTIVE)) reset();
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "+" || e.key === "=") zoomIn();
      else if (e.key === "-") zoomOut();
      else if (e.key === "0") reset();
    },
  };

  return { view, dragging, bind, zoomIn, zoomOut, reset };
}
