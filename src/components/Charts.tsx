import { fullAt } from "../forecast";
import { useLayoutEffect, useRef, useState } from "react";
import type { DayPoint, NameValue, PlanLimit } from "../api";
import { dayLabel, duration, money, moneyTick, tokens, weekdayLabel } from "../format";
import { providerName } from "./Agents";
import { AgentIcon } from "./Agents";

const levelOf = (p: number) => (p >= 90 ? "limit-high" : p >= 70 ? "limit-mid" : "");

/** Plan usage as one tile per limit. Codex and Claude Code report real numbers (as of their last
 *  update); Copilot's and Claude's VS Code figures are estimates from this computer's logs. */
export function LimitBars({ limits, now }: { limits: PlanLimit[]; now: number }) {
  return (
    <ul className="limit-tiles">
      {limits.map((l) => {
        const age = l.as_of ? now - new Date(l.as_of).getTime() : 0;
        const full = fullAt(l, now);
        const resets = l.resets_at ? duration(new Date(l.resets_at).getTime() - now) : null;
        const percent = Math.round(l.used_percent);
        return (
          <li key={`${l.provider}-${l.window}`} className={`limit-tile ${levelOf(l.used_percent)}`}>
            <div className="limit-heading">
              <div className="limit-name">
                <span className={`limit-agent limit-agent-${l.provider}`}><AgentIcon provider={l.provider} size={12} />{providerName(l.provider)}</span>
                <strong className="limit-window">{l.window}</strong>
              </div>
              {l.estimate && <span className="limit-tag" title="Estimated from this computer's logs, not reported by the agent">Estimate</span>}
            </div>
            <div className="limit-usage">
              <span className="limit-percent">{l.estimate ? "~" : ""}{percent}<span>%</span></span>
              <span className="limit-used">used</span>
            </div>
            <div className="limit-meter" role="meter" aria-label={`${providerName(l.provider)} ${l.window} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, percent))} aria-valuetext={`${l.estimate ? "Approximately " : ""}${percent}% used`}>
              <div className="limit-meter-fill" style={{ width: `${Math.max(0, Math.min(100, l.used_percent))}%` }} />
            </div>
            <div className="limit-info">
              {resets && <span className="limit-line">Resets in {resets}</span>}
              {l.detail && <span className="limit-line">{l.detail}</span>}
              {full !== null && <span className="limit-line limit-warn">Full in {duration(full - now)} at this pace</span>}
              {age > 5 * 60_000 && <span className="limit-line">Updated {duration(age)} ago</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Rounded 4px top corners, square at the baseline. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** "Nice" axis maximum: 1, 2, 2.5 or 5 × 10^n. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

/** Daily cost columns with a hover tooltip and a screen-reader table. */
export function DailyBars({ days, height = 200 }: { days: DayPoint[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = height, top = 8, bottom = 24, left = 48;
  const plotW = Math.max(0, width - left);
  const plotH = H - top - bottom;
  const max = niceMax(Math.max(...days.map((d) => d.cost)));
  const slot = plotW / days.length;
  const barW = Math.max(2, slot - 2); // 2px surface gap between bars
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const labelEvery = days.length > 14 ? 5 : 1;
  const h = hover === null ? null : days[hover];

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Estimated cost per day">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line className="grid" x1={left} x2={width} y1={y(max * f)} y2={y(max * f)} />
              <text className="tick" x={left - 8} y={y(max * f) + 4} textAnchor="end">{moneyTick(max * f, max)}</text>
            </g>
          ))}
          {days.map((d, i) => {
            const x = left + i * slot + (slot - barW) / 2;
            const bh = Math.max(d.cost > 0 ? 2 : 0, (d.cost / max) * plotH);
            return (
              <g key={d.date}>
                <path className={`bar ${hover !== null && hover !== i ? "bar-dim" : ""}`} d={barPath(x, top + plotH - bh, barW, bh)} />
                {i % labelEvery === (days.length - 1) % labelEvery && (
                  <text className="tick" x={i === days.length - 1 ? x + barW : x + barW / 2} y={H - 6} textAnchor={i === days.length - 1 ? "end" : "middle"}>
                    {days.length > 14 ? dayLabel(d.date) : weekdayLabel(d.date)}
                  </text>
                )}
                {/* hit target: the whole column, wider than the bar */}
                <rect x={left + i * slot} y={top} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
              </g>
            );
          })}
          <line className="baseline" x1={left} x2={width} y1={top + plotH} y2={top + plotH} />
        </svg>
      )}
      {h && hover !== null && (
        <div className="tooltip" style={{ left: Math.min(left + hover * slot + slot / 2, width - 90), top: y(h.cost) - 8 }}>
          <strong>{dayLabel(h.date)}</strong>
          <span>{money(h.cost)}</span>
          <span className="muted">{tokens(h.tokens)} tokens</span>
        </div>
      )}
      <table className="sr-only">
        <caption>Estimated cost per day</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}><th scope="row">{d.date}</th><td>{money(d.cost)}</td><td>{d.tokens} tokens</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ranked horizontal bars (HTML, so labels never collide). One series, one color. */
export function RankedBars({ items, empty, share = false }: { items: NameValue[]; empty: string; share?: boolean }) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  const max = Math.max(...items.map((i) => i.cost), 0.0001);
  const total = items.reduce((s, i) => s + i.cost, 0) || 1;
  return (
    <ul className="ranked">
      {items.map((i) => (
        <li key={i.name} title={`${i.name}: ${money(i.cost)} · ${tokens(i.tokens)} tokens`}>
          <div className="ranked-row">
            <span className="ranked-name">{i.name}</span>
            <span className="ranked-value">{money(i.cost)}{share && <span className="muted"> · {Math.round((i.cost / total) * 100)}%</span>}</span>
          </div>
          <div className="track">
            <div className="track-fill" style={{ width: `${Math.max(1, (i.cost / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Requests by weekday × hour. One hue; intensity = volume; empty cells recede. */
export function Heatmap({ grid }: { grid: number[][] }) {
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const [cursor, setCursor] = useState({ d: 0, h: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...grid.flat());
  const hv = hover ? grid[hover.d][hover.h] : 0;
  const peak = grid.flatMap((row, d) => row.map((value, h) => ({ d, h, value }))).reduce<{ d: number; h: number; value: number } | null>((best, cell) => !best || cell.value > best.value ? cell : best, null);
  const move = (e: React.KeyboardEvent, d: number, h: number) => {
    const change = e.key === "ArrowRight" ? [0, 1] : e.key === "ArrowLeft" ? [0, -1] : e.key === "ArrowDown" ? [1, 0] : e.key === "ArrowUp" ? [-1, 0] : null;
    if (!change) return;
    e.preventDefault();
    const next = { d: Math.max(0, Math.min(grid.length - 1, d + change[0])), h: Math.max(0, Math.min(grid[d].length - 1, h + change[1])) };
    setCursor(next);
    ref.current?.querySelector<HTMLButtonElement>(`[data-cell="${next.d}-${next.h}"]`)?.focus();
  };
  return (
    <div className="heatmap-wrap" onMouseLeave={() => setHover(null)}>
      <div className="heatmap" role="grid" aria-label="Requests by weekday and hour, last 30 days" ref={ref}>
        {grid.map((row, d) => (
          <div className="heatmap-row" role="row" key={d}>
            <span className="tick heatmap-day" role="rowheader">{DAYS[d]}</span>
            {row.map((v, h) => (
              <button
                key={h}
                type="button"
                role="gridcell"
                data-cell={`${d}-${h}`}
                tabIndex={cursor.d === d && cursor.h === h ? 0 : -1}
                aria-label={`${DAYS[d]} ${h}:00 to ${h + 1}:00, ${v} requests`}
                className={`cell ${v === 0 ? "cell-empty" : ""}`}
                style={v ? { opacity: 0.25 + 0.75 * (v / max) } : undefined}
                onMouseEnter={() => setHover({ d, h })}
                onFocus={() => { setCursor({ d, h }); setHover({ d, h }); }}
                onBlur={() => setHover(null)}
                onKeyDown={(e) => move(e, d, h)}
              />
            ))}
          </div>
        ))}
        <div className="heatmap-row" aria-hidden="true">
          <span className="heatmap-day" />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="tick heatmap-hour">{h % 6 === 0 ? `${h}:00` : ""}</span>
          ))}
        </div>
      </div>
      <p className="heatmap-readout" aria-live="polite">
        {hover ? `${DAYS[hover.d]} ${hover.h}:00–${hover.h + 1}:00 · ${hv} request${hv === 1 ? "" : "s"}` : peak && peak.value > 0 ? `Busiest: ${DAYS[peak.d]} ${peak.h}:00 · ${peak.value} requests` : "No requests yet"}
      </p>
      <p className="footnote">Hover or use arrow keys to explore hours. Times are local.</p>
    </div>
  );
}
