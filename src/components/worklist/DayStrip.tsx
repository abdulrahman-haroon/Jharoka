import type { Span } from "../../api";
import { bars } from "../../features/worklist";
import { duration } from "../../format";

const total = (spans: Span[], kind: Span["kind"]) => spans.filter((s) => s.kind === kind).reduce((ms, s) => ms + (s.to - s.from) * 1000, 0);

export function DayStrip({ spans, start, now }: { spans: Span[]; start: number; now: number }) {
  const label = `Today: worked ${duration(total(spans, "work"))}, waited for you ${duration(total(spans, "wait"))}`;
  return (
    <span className="wl-strip" role="img" aria-label={label} title={label}>
      {bars(spans, start, now).map((b, i) => <i key={i} className={`wl-bar-${b.kind}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />)}
    </span>
  );
}
