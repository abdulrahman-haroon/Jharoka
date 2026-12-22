import { useEffect, useState } from "react";
import { systemStats, type SystemStats } from "../api";

const EVERY_MS = 3000;

export function useMachine(): SystemStats | null {
  const [stats, setStats] = useState<SystemStats | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      systemStats().then((s) => { if (alive) setStats(s); }).catch(() => { if (alive) setStats(null); });
    };
    read();
    const timer = setInterval(read, EVERY_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return stats;
}

export const gigabytes = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;
