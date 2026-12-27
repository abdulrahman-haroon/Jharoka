import { useState } from "react";
import { studioSave, studioSuggest, type StudioPlan } from "../../api";
import { openStudio } from "../../features/studio";
import { PlanCard } from "./PlanCard";

type Asking = { plan: StudioPlan; text: string; start: (tools: string[], stopAsking: boolean) => void; cancel: () => void };

export function useStudioAsk() {
  const [asking, setAsking] = useState<Asking | null>(null);

  const ask = (text: string, go: (tools: string[] | null) => Promise<string>) =>
    studioSuggest(text).catch(() => null).then((plan) => {
      if (!plan) return go(null);
      return new Promise<string>((resolve, reject) => setAsking({
        plan, text,
        start: (tools, stopAsking) => {
          setAsking(null);
          (stopAsking ? studioSave({ ...plan.studio, ask: false }) : Promise.resolve()).then(() => go(tools)).then(resolve, reject);
        },
        cancel: () => { setAsking(null); reject(""); },
      }));
    });

  const card = asking && <PlanCard prompt={asking.text} plan={asking.plan} onStart={asking.start} onCancel={asking.cancel} onStudio={() => { asking.cancel(); openStudio(); }} />;
  return { ask, card };
}
