import { useEffect, useState } from "react";
import { getSettings, localWarm } from "../api";

export const LOCAL_EVENT = "jharoka-local";
export const openLocalModels = () => window.dispatchEvent(new Event(LOCAL_EVENT));
import { providerName } from "../components/Agents";

export function useLocalModels() {
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => { getSettings().then((s) => setModels(s.local_models ?? []), () => {}); }, []);
  return models;
}

export function localChoice(agent: string, claudeModel: string, locals: string[]) {
  const onLocal = agent === "claude" && claudeModel.startsWith("local:");
  return {
    value: onLocal ? "local" : agent,
    ids: ["local"],
    name: onLocal ? providerName("local") : null,
    empty: !locals.length,
    pick: (next: string, setClaude: (model: string) => void) => {
      if (next === "local" && !locals.length) return agent;
      if (next === "local") {
        setClaude(`local:${locals[0]}`);
        localWarm(locals[0]).catch(() => {});
        return "claude";
      }
      if (next === "claude" && claudeModel.startsWith("local:")) setClaude("");
      return next;
    },
  };
}
