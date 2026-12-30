import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { studioSave, studioSuggest, taskQueue, taskSend, type StudioPlan } from "../../api";
import { openStudio } from "../../features/studio";
import { PlanCard, type Choice } from "./PlanCard";
import { SendMenu } from "./SendMenu";

type Request = { context?: number | null; project: string; text: string; session?: string | null; loaded?: string[] | null; go: (tools: string[] | null, plain?: boolean, better?: string, changed?: boolean) => Promise<string> };
type Asking = Omit<Request, "go" | "loaded"> & { loaded: string[] | null; context: number; plan: StudioPlan; start: (choice: Choice) => void; cancel: () => void };

const offered = new Set<string>();

export function useStudioAsk() {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [full, setFull] = useState(false);
  const open = useRef<Asking | null>(null);
  open.current = asking;
  const planning = useRef(false);
  planning.current = full;

  const ask = ({ project, text, session, loaded = null, context, go }: Request) =>
    studioSuggest(text, loaded).catch(() => null).then((found) => {
      const needs = found?.needs.filter((n) => !session || !offered.has(`${session}:${n.title}`)) ?? [];
      if (!found || (loaded && needs.length === 0 && found.studio.when !== "always")) return go(null);
      const plan = { ...found, needs };
      setFull(false);
      return new Promise<string>((resolve, reject) => setAsking({
        project, text, session, loaded, plan, context: context ?? 0,
        start: ({ tools, team, plain, text: better, changed: restart, tidy }) => {
          setAsking(null);
          if (session) needs.forEach((n) => offered.add(`${session}:${n.title}`));
          const changed = team.join() !== plan.studio.team.join();
          (changed ? studioSave({ ...plan.studio, team }) : Promise.resolve())
            .then(() => go(plain || (loaded && tools.length === 0) ? null : tools, plain, better, restart))
            .then((id) => {
              if (tidy) taskQueue(id, "/simplify").catch(() => taskSend(id, "/simplify")).catch(() => {});
              return id;
            })
            .then(resolve, reject);
        },
        cancel: () => { setAsking(null); reject(""); },
      }));
    });

  const cancelQuick = () => { if (!planning.current) open.current?.cancel(); };

  const quick = (a: Asking) => {
    const added = !a.loaded && a.plan.base_tokens > 0 ? ` · team and rules add about ${a.plan.base_tokens.toLocaleString("en-US")} tokens` : "";
    const suggest = (a.plan.needs.length ? `Suggested: ${a.plan.needs.map((n) => n.title).join(", ")}` : "Tools, team, rules, better prompt") + added;
    return <SendMenu suggest={suggest} onPlain={() => a.start({ tools: [], team: a.plan.studio.team, plain: true })} onSetup={() => setFull(true)} onCancel={a.cancel} />;
  };

  const card = (runs: ReactNode, agent: string, onThrifty?: () => void) => asking && (!full ? quick(asking) : createPortal(
    <PlanCard runs={runs} onThrifty={onThrifty} agent={agent} session={asking.session ?? null} context={asking.context} project={asking.project} prompt={asking.text} loaded={asking.loaded} plan={asking.plan} onStart={asking.start} onCancel={asking.cancel} onStudio={() => { asking.cancel(); openStudio(); }} />,
    document.querySelector(".shell") ?? document.body,
  ));
  return { ask, card, cancelQuick, choosing: !!asking && !full };
}
