export type View = { scale: number; x: number; y: number };
export type Size = { w: number; h: number };
export type Point = { x: number; y: number };

export const MIN_SCALE = 0.6;
export const MAX_SCALE = 3;
export const HOME: View = { scale: 1, x: 0, y: 0 };

const KEEP_VISIBLE = 0.25;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function limit(v: View, size: Size): View {
  const scale = clamp(v.scale, MIN_SCALE, MAX_SCALE);
  if (Math.abs(scale - 1) < 0.01) return HOME;
  return {
    scale,
    x: clamp(v.x, size.w * KEEP_VISIBLE - size.w * scale, size.w * (1 - KEEP_VISIBLE)),
    y: clamp(v.y, size.h * KEEP_VISIBLE - size.h * scale, size.h * (1 - KEEP_VISIBLE)),
  };
}

export function zoomAt(v: View, factor: number, at: Point, size: Size): View {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / v.scale;
  return limit({ scale, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k }, size);
}

export function panBy(v: View, dx: number, dy: number, size: Size): View {
  return limit({ ...v, x: v.x + dx, y: v.y + dy }, size);
}

export function toWorld(v: View, p: Point): Point {
  return { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale };
}
