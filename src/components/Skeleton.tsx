import { useEffect, useState } from "react";
import { Logo } from "./Logo";

const STEPS = ["Reading your Claude Code sessions", "Reading Copilot and Codex sessions", "Counting tokens and cost", "Working out what needs you"];

export function BootScreen() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const step = Math.min(STEPS.length - 1, Math.floor(elapsed / 2));
  return (
    <div className="bootscreen" role="status" aria-live="polite">
      <div className="bootscreen-mark">
        <span className="bootscreen-ring" aria-hidden="true" />
        <Logo size={72} bare />
      </div>
      <strong className="bootscreen-step">{STEPS[step]}…</strong>
      <span className="bootscreen-hint">The first start reads your whole history, which can take a few seconds. After that it is instant.{elapsed >= 3 ? ` ${elapsed}s` : ""}</span>
    </div>
  );
}

export function PageSkeleton() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const step = Math.min(STEPS.length - 1, Math.floor(elapsed / 2));
  return (
    <div className="skeleton-page" role="status" aria-live="polite">
      <div className="boot">
        <span className="boot-logo"><Logo size={44} bare /></span>
        <div className="boot-text">
          <strong>{STEPS[step]}…</strong>
          <span className="muted">A big history takes a few seconds the first time Jharoka starts; after that it is instant. {elapsed}s</span>
        </div>
      </div>
      <div className="skeleton-kpis">
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className="sk sk-kpi" style={{ animationDelay: `${i * 0.12}s` }} />)}
      </div>
      <span className="sk sk-card" />
      <span className="sk sk-row" style={{ animationDelay: "0.1s" }} />
      <span className="sk sk-row" style={{ animationDelay: "0.2s" }} />
    </div>
  );
}
