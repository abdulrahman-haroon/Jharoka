import { useEffect, useState } from "react";
import { Logo } from "./Logo";

const READING = "Reading your agent history";

export function BootScreen() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="bootscreen" role="status" aria-live="polite">
      <div className="bootscreen-mark">
        <span className="bootscreen-ring" aria-hidden="true" />
        <Logo size={72} bare />
      </div>
      <strong className="bootscreen-step">{READING}…</strong>
      <span className="bootscreen-hint">Jharoka reads the last month of history each time it starts. A large history takes a few seconds.{elapsed >= 3 ? ` ${elapsed}s` : ""}</span>
    </div>
  );
}

export function PageSkeleton() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="skeleton-page" role="status" aria-live="polite">
      <div className="boot">
        <span className="boot-logo"><Logo size={44} bare /></span>
        <div className="boot-text">
          <strong>{READING}…</strong>
          <span className="muted">A large history takes a few seconds each time Jharoka starts. {elapsed}s</span>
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
