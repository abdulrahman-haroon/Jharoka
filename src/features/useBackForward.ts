import { useEffect, useRef } from "react";
import { emptyTrail, landed, move, visit, type Trail } from "./backForward";

const SETTLE_MS = 250;

export function useBackForward<T>(key: string, value: T, restore: (value: T) => void) {
  const trail = useRef<Trail<T>>(emptyTrail<T>());
  const restoring = useRef(false);
  const latest = useRef({ value, restore });
  latest.current = { value, restore };

  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(() => {
      trail.current = (restoring.current ? landed : visit)(trail.current, key, latest.current.value);
      restoring.current = false;
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key]);

  useEffect(() => {
    const go = (by: -1 | 1) => {
      const next = move(trail.current, by);
      if (next === trail.current) return;
      trail.current = next;
      restoring.current = true;
      latest.current.restore(next.list[next.at].value);
    };
    const side = (e: MouseEvent) => (e.button === 3 ? -1 : e.button === 4 ? 1 : 0);
    const swallow = (e: MouseEvent) => { if (side(e)) e.preventDefault(); };
    const up = (e: MouseEvent) => { const by = side(e); if (by) { e.preventDefault(); go(by); } };
    const arrows = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      go(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("keydown", arrows);
    return () => {
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("keydown", arrows);
    };
  }, []);
}
