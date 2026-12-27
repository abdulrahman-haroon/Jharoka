import type { Span } from "../../api";
import { clock } from "../../features/projects";
import { bars, type Tick } from "../../features/worklist";
import { duration } from "../../format";

export const spanTotal = (spans: Span[], kind: Span["kind"]) => spans.filter((s) => s.kind === kind).reduce((ms, s) => ms + (s.to - s.from) * 1000, 0);

const NAME = { work: "Agent working", wait: "Waiting for your reply" };

export function DayStrip({ spans, start, now, ticks }: { spans: Span[]; start: number; now: number; ticks: Tick[] }) {
  return (
    <span className="wl-strip" aria-hidden="true">
      {ticks.map((t) => <u key={t.at} style={{ left: `${t.left}%` }} />)}
      {bars(spans, start, now).map((b, i) => (
        <i key={i} className={`wl-bar-${b.kind}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} title={`${NAME[b.kind]}\n${clock(spans[i].from * 1000)} to ${clock(spans[i].to * 1000)} (${duration((spans[i].to - spans[i].from) * 1000)})`} />
      ))}
    </span>
  );
}
