import { useStored } from "../features/useStored";

const VIEWS = [["worklist", "Worklist"], ["orbit", "Orbit"]] as const;
export type HomeView = (typeof VIEWS)[number][0];

export function useHomeView(): [HomeView, (view: HomeView) => void] {
  const [view, setView] = useStored("agentpulse.homeView", "worklist");
  return [view === "orbit" ? "orbit" : "worklist", setView];
}

export function HomeSwitch({ view, onView }: { view: HomeView; onView: (view: HomeView) => void }) {
  return (
    <div className="sh-switch" role="group" aria-label="Home view">
      {VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => onView(id)}>{label}</button>)}
    </div>
  );
}
