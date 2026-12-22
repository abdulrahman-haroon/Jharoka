import { useEffect, useState } from "react";
import { remoteSessions } from "../api";

const EVERY_MS = 5000;

export function useRemote(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let alive = true;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      remoteSessions().then((list) => { if (alive) setIds(new Set(list)); }).catch(() => { if (alive) setIds(new Set()); });
    };
    read();
    const timer = setInterval(read, EVERY_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return ids;
}
