import type { Setup } from "./useSetup";

export function SetupBar({ setup, onOpen }: { setup: Setup; onOpen: (step: number) => void }) {
  if (!setup.ready) return null;
  const first = setup.required[0];
  if (first) {
    return (
      <div className="ob-bar ob-bar-need" role="alert">
        <span className="sh-dot sh-need" aria-hidden="true" />
        <b>{first.title}.</b>
        <span className="ob-bar-text">{first.detail}{setup.required.length > 1 ? ` (${setup.required.length} steps left)` : ""}</span>
        <button type="button" className="sh-btn sh-pri" onClick={() => onOpen(first.step)}>Fix it</button>
      </div>
    );
  }
  if (setup.optional.length > 0 && !setup.later && setup.onboarded) {
    return (
      <div className="ob-bar" role="status">
        <span className="sh-dot sh-work" aria-hidden="true" />
        <b>{setup.optional.length} optional step{setup.optional.length === 1 ? "" : "s"} left:</b>
        <span className="ob-bar-text">{setup.optional.map((i) => i.title.toLowerCase()).join(", ")}.</span>
        <button type="button" className="sh-btn sh-ghost" onClick={setup.postpone}>Not now</button>
        <button type="button" className="sh-btn" onClick={() => onOpen(setup.optional[0].step)}>Review</button>
      </div>
    );
  }
  return null;
}
