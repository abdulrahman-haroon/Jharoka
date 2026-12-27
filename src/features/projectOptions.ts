import { createContext, useContext } from "react";
import type { Option } from "../components/SearchSelect";

export const ProjectGroupLabel = createContext<(name: string) => string>(() => "");

const LAST = "No GitHub account";

export function useProjectOptions(names: string[]): Option[] {
  const groupOf = useContext(ProjectGroupLabel);
  return names
    .map((name) => ({ value: name, label: name, group: groupOf(name) || LAST }))
    .sort((a, b) => Number(a.group === LAST) - Number(b.group === LAST) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}
