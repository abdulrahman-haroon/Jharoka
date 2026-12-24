import { useEffect, useState } from "react";
import { dayActivity, type DayActivity } from "../api";

const EVERY_MS = 30_000;

/** Null until the first answer. */
export function useDayActivity(): DayActivity | null {
  const [days, setDays] = useState<DayActivity | null>(null);
  useEffect(() => {
    const load = () => { if (!document.hidden) dayActivity().then(setDays).catch(() => setDays((last) => last ?? {})); };
    load();
    const t = setInterval(load, EVERY_MS);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, []);
  return days;
}
