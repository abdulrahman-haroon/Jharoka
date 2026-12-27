import { useState } from "react";
import { createPortal } from "react-dom";
import { studioSave, studioSuggest, type StudioPlan } from "../../api";
import { openStudio } from "../../features/studio";
import { PlanCard } from "./PlanCard";

type Request = { project: string; text: string; session?: string | null; loaded?: string[] | null; go: (tools: string[] | null) => Promise<string> };
type Asking = Omit<Request, "go" | "loaded"> & { loaded: string[] | null; plan: StudioPlan; start: (choice: { tools: string[]; team: string[]; stopAsking: boolean }) => void; cancel: () => void };

const offered = new Set<string>();

export function useStudioAsk() {
  const [asking, setAsking] = useState<Asking | null>(null);

  const ask = ({ project, text, session, loaded = null, go }: Request) =>
    studioSuggest(text, loaded).catch(() => null).then((found) => {
      const needs = found?.needs.filter((n) => !session || !offered.has(`${session}:${n.title}`)) ?? [];
      if (!found || (loaded && needs.length === 0)) return go(null);
      const plan = { ...found, needs };
      return new Promise<string>((resolve, reject) => setAsking({
        project, text, session, loaded, plan,
        start: ({ tools, team, stopAsking }) => {
          setAsking(null);
          if (session) needs.forEach((n) => offered.add(`${session}:${n.title}`));
          const changed = stopAsking || team.join() !== plan.studio.team.join();
          (changed ? studioSave({ ...plan.studio, team, ask: !stopAsking }) : Promise.resolve())
            .then(() => go(loaded && tools.length === 0 ? null : tools))
            .then(resolve, reject);
        },
        cancel: () => { setAsking(null); reject(""); },
      }));
    });

  const card = asking && createPortal(
    <PlanCard project={asking.project} prompt={asking.text} loaded={asking.loaded} plan={asking.plan} onStart={asking.start} onCancel={asking.cancel} onStudio={() => { asking.cancel(); openStudio(); }} />,
    document.querySelector(".shell") ?? document.body,
  );
  return { ask, card };
}
