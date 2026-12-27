export function arrange(ids: string[], order: string[], pinned: string[]): string[] {
  const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length + ids.indexOf(id) : i; };
  return [...ids].sort((a, b) => Number(pinned.includes(b)) - Number(pinned.includes(a)) || at(a) - at(b));
}

export function moveTo(shown: string[], id: string, target: string): string[] {
  const from = shown.indexOf(id);
  const to = shown.indexOf(target);
  if (from < 0 || to < 0 || from === to) return shown;
  const next = shown.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}
