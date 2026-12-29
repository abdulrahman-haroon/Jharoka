import type { ChatTab } from "../components/ide/Tabs";

export type Pane = ChatTab & { id: string };
export type Grid = { id: string; name: string; size: [number, number] | null; panes: Pane[] };

export const MIN_PANE_W = 360;
export const MIN_PANE_H = 280;

export const sameChat = (a: ChatTab, b: ChatTab) => (!!a.task && a.task === b.task) || (!!a.session && a.session === b.session);
export const inGrid = (grids: Grid[], tab: ChatTab) => grids.some((g) => g.panes.some((p) => sameChat(p, tab)));

export const fits = (width: number, height: number): [number, number] => [Math.max(1, Math.floor(width / MIN_PANE_W)), Math.max(1, Math.floor(height / MIN_PANE_H))];

export function layout(count: number, size: [number, number] | null, max: [number, number]) {
  const n = Math.max(1, count);
  const cols = Math.min(max[0], size ? size[0] : n <= 3 ? n : Math.ceil(Math.sqrt(n)));
  const rows = size ? Math.min(max[1], size[1]) : Math.min(max[1], Math.ceil(n / cols));
  const cells = size ? Math.max(cols * rows, count) : Math.max(Math.ceil(n / cols) * cols, 1);
  return { cols, rows, cells };
}

export function addPane(grids: Grid[], gridId: string, pane: Pane): Grid[] {
  return grids.map((g) => {
    if (g.id === gridId) return g.panes.some((p) => sameChat(p, pane)) ? g : { ...g, panes: [...g.panes, pane] };
    const panes = g.panes.filter((p) => !sameChat(p, pane));
    return panes.length === g.panes.length ? g : { ...g, panes };
  });
}

export const newGridName = (grids: Grid[]) => {
  let n = 1;
  while (grids.some((g) => g.name === `Group ${n}`)) n += 1;
  return `Group ${n}`;
};

export function readGrids(json: string): Grid[] {
  try {
    const list = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list
      .filter((g) => typeof g?.id === "string" && typeof g.name === "string" && Array.isArray(g.panes))
      .map((g) => ({
        id: g.id,
        name: g.name,
        size: Array.isArray(g.size) && g.size.length === 2 && g.size.every((v: unknown) => Number.isInteger(v) && (v as number) > 0) ? g.size : null,
        panes: g.panes.filter((p: Pane) => typeof p?.id === "string" && typeof p.project === "string" && typeof p.title === "string"),
      }));
  } catch {
    return [];
  }
}
