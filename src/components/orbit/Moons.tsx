import type { Lane, Moon } from "../../features/workspace";

const SLOTS: [number, number][] = [[-31, 0], [31, 0], [-27, 16], [27, 16]];
const RADIUS = 7.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const LANE_TEXT: Record<Lane, string> = { need: "needs you", work: "running", review: "ready to look at", idle: "idle" };
const LANE_ORDER: Lane[] = ["need", "review", "work", "idle"];

export function moonSummary(moons: Moon[]) {
  if (moons.length === 0) return "no chats";
  const parts = LANE_ORDER.map((lane) => [lane, moons.filter((m) => m.lane === lane).length] as const).filter(([, n]) => n > 0).map(([lane, n]) => `${n} ${LANE_TEXT[lane]}`);
  return `${moons.length} chat${moons.length === 1 ? "" : "s"}: ${parts.join(", ")}`;
}

function moonTitle(m: Moon) {
  const parts = [m.title, LANE_TEXT[m.lane]];
  if (m.contextPct != null) parts.push(`${m.contextPct}% of context${m.big ? ", a new chat would be cheaper" : ""}`);
  if (m.cost > 0) parts.push(`$${m.cost.toFixed(2)}`);
  return parts.join(" · ");
}

function Dot({ m, x, y }: { m: Moon; x: number; y: number }) {
  const filled = m.contextPct == null ? 0 : (Math.min(100, m.contextPct) / 100) * CIRCUMFERENCE;
  return (
    <span className={`orbit-moon orbit-moon-${m.lane} ${m.big ? "orbit-moon-big" : ""}`} style={{ left: `calc(50% + ${x}px - 9px)`, top: `calc(50% + ${y}px - 9px)` }} title={moonTitle(m)}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle className="orbit-moon-track" cx="9" cy="9" r={RADIUS} />
        {filled > 0 && <circle className="orbit-moon-arc" cx="9" cy="9" r={RADIUS} strokeDasharray={`${filled} ${CIRCUMFERENCE}`} transform="rotate(-90 9 9)" />}
        <circle className="orbit-moon-core" cx="9" cy="9" r="3.6" />
      </svg>
    </span>
  );
}

export function Moons({ moons }: { moons: Moon[] }) {
  const order = [...moons].sort((a, b) => LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane));
  const shown = order.slice(0, SLOTS.length);
  const more = order.length - shown.length;
  return (
    <>
      {shown.map((m, i) => <Dot key={m.id} m={m} x={SLOTS[i][0]} y={SLOTS[i][1]} />)}
      {more > 0 && <span className="orbit-moon-more" style={{ left: "calc(50% + 0px - 10px)", top: "calc(50% - 34px)" }} title={`${more} more chats`}>+{more}</span>}
    </>
  );
}
