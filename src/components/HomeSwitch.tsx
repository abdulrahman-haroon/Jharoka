import { useStored } from "../features/useStored";

const VIEWS = [["worklist", "Worklist"], ["orbit", "Orbit"]] as const;
export type HomeView = (typeof VIEWS)[number][0];

export function useHomeView(): [HomeView, (view: HomeView) => void] {
  const [view, setView] = useStored("agentpulse.homeView", "worklist");
  return [view === "orbit" ? "orbit" : "worklist", setView];
}

export function ViewSwitch<T extends string>({ label, options, value, onPick }: { label: string; options: readonly (readonly [T, string, number?])[]; value: string; onPick: (id: T) => void }) {
  return (
    <div className="sh-switch" role="group" aria-label={label}>
      {options.map(([id, text, count]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onPick(id)}>{text}{!!count && <span className="ide-badge">{count}</span>}</button>)}
    </div>
  );
}
