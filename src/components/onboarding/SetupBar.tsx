import { useState } from "react";
import { openGithub } from "../../api";
import type { Setup } from "./useSetup";

const STAR_KEY = "agentpulse.star";
const STAR_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

function starDue() {
  const seen = localStorage.getItem(STAR_KEY);
  if (!seen) localStorage.setItem(STAR_KEY, String(Date.now()));
  return Date.now() - Number(seen ?? Date.now()) >= STAR_AFTER_MS;
}

export function SetupBar({ setup, onOpen }: { setup: Setup; onOpen: (step: number) => void }) {
  const [star, setStar] = useState(starDue);
  const closeStar = () => {
    localStorage.setItem(STAR_KEY, "done");
    setStar(false);
  };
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
  if (star && setup.onboarded) {
    return (
      <div className="ob-bar" role="status">
        <b>Finding Jharoka useful?</b>
        <span className="ob-bar-text">A star on GitHub helps other people find it.</span>
        <button type="button" className="sh-btn sh-ghost" onClick={closeStar}>No thanks</button>
        <button type="button" className="sh-btn sh-pri" onClick={() => { openGithub("https://github.com/abdulrahman-haroon/Jharoka").then(closeStar).catch(() => {}); }}>Star on GitHub</button>
      </div>
    );
  }
  return null;
}
