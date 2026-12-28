export type Trail<T> = { list: { key: string; value: T }[]; at: number };

export const emptyTrail = <T>(): Trail<T> => ({ list: [], at: -1 });

export function visit<T>(trail: Trail<T>, key: string, value: T): Trail<T> {
  if (trail.list[trail.at]?.key === key) return trail;
  const list = [...trail.list.slice(0, trail.at + 1), { key, value }].slice(-50);
  return { list, at: list.length - 1 };
}

export function move<T>(trail: Trail<T>, by: -1 | 1): Trail<T> {
  const at = trail.at + by;
  return at < 0 || at >= trail.list.length ? trail : { list: trail.list, at };
}

export function landed<T>(trail: Trail<T>, key: string, value: T): Trail<T> {
  return { list: trail.list.map((entry, i) => (i === trail.at ? { key, value } : entry)), at: trail.at };
}
