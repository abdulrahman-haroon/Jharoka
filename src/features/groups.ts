import type { Groups } from "../api";
import type { ProjectInfo } from "./projects";
import { useStored } from "./useStored";

export const NO_GROUP = "other";

export type GroupInfo = { key: string; label: string; hue: number; count: number; need: number; work: number };

const pretty = (key: string) => (key === NO_GROUP ? "No GitHub account" : key.charAt(0).toUpperCase() + key.slice(1));

export const hueOf = (key: string) => [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);

export const groupColor = (key: string) => `hsl(${hueOf(key)} 62% 62%)`;

export const groupLabel = (key: string, g: Groups) => g.labels[key] || pretty(key);

export function buildGroups(infos: ProjectInfo[], g: Groups): GroupInfo[] {
  const map = new Map<string, GroupInfo>();
  for (const p of infos) {
    const k = p.group || NO_GROUP;
    const e = map.get(k) ?? { key: k, label: groupLabel(k, g), hue: hueOf(k), count: 0, need: 0, work: 0 };
    e.count += 1;
    if (p.tone === "need") e.need += 1;
    if (p.tone === "work") e.work += 1;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => Number(a.key === NO_GROUP) - Number(b.key === NO_GROUP) || a.label.localeCompare(b.label));
}

export const useGroupPick = () => useStored("agentpulse.group", "");
