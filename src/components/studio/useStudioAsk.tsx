import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { studioSave, studioSuggest, type StudioPlan } from "../../api";
import { openStudio } from "../../features/studio";
import { PlanCard, type Choice } from "./PlanCard";

type Request = { context?: number | null; project: string; text: string; session?: string | null; loaded?: string[] | null; go: (tools: string[] | null, plain?: boolean, better?: string) => Promise<string> };
type Asking = Omit<Request, "go" | "loaded"> & { loaded: string[] | null; context: number; plan: StudioPlan; start: (choice: Choice) => void; cancel: () => void };

const offered = new Set<string>();

export function useStudioAsk() {
  const [asking, setAsking] = useState<Asking | null>(null);

  const ask = ({ project, text, session, loaded = null, context, go }: Request) =>
    studioSuggest(text, loaded).catch(() => null).then((found) => {
      const needs = found?.needs.filter((n) => !session || !offered.has(`${session}:${n.title}`)) ?? [];
      if (!found || (loaded && needs.length === 0 && found.studio.when !== "always")) return go(null);
      const plan = { ...found, needs };
      return new Promise<string>((resolve, reject) => setAsking({
        project, text, session, loaded, plan, context: context ?? 0,
        start: ({ tools, team, plain, text: better }) => {
          setAsking(null);
          if (session) needs.forEach((n) => offered.add(`${session}:${n.title}`));
          const changed = team.join() !== plan.studio.team.join();
          (changed ? studioSave({ ...plan.studio, team }) : Promise.resolve())
            .then(() => go(plain || (loaded && tools.length === 0) ? null : tools, plain, better))
            .then(resolve, reject);
        },
        cancel: () => { setAsking(null); reject(""); },
      }));
    });

  const card = (runs: ReactNode, agent: string, onThrifty?: () => void) => asking && createPortal(
    <PlanCard runs={runs} onThrifty={onThrifty} agent={agent} session={asking.session ?? null} context={asking.context} project={asking.project} prompt={asking.text} loaded={asking.loaded} plan={asking.plan} onStart={asking.start} onCancel={asking.cancel} onStudio={() => { asking.cancel(); openStudio(); }} />,
    document.querySelector(".shell") ?? document.body,
  );
  return { ask, card };
}
