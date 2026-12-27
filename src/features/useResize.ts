import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useStored } from "./useStored";

export function useResize(key: string, fallback: number, min: number, max: number, side: "left" | "right") {
  const [stored, setStored] = useStored(key, String(fallback));
  const width = Math.min(max, Math.max(min, Number(stored) || fallback));
  const set = (next: number) => setStored(String(Math.round(Math.min(max, Math.max(min, next)))));
  const grow = side === "left" ? 1 : -1;
  const handle = {
    role: "separator",
    "aria-orientation": "vertical" as const,
    "aria-valuenow": width,
    "aria-valuemin": min,
    "aria-valuemax": max,
    tabIndex: 0,
    onPointerDown: (e: ReactPointerEvent) => {
      e.preventDefault();
      const from = e.clientX;
      const move = (ev: PointerEvent) => set(width + (ev.clientX - from) * grow);
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      set(width + (e.key === "ArrowRight" ? 24 : -24) * grow);
    },
  };
  return [width, handle, set] as const;
}
