import { useEffect, useMemo, useState } from "react";
import { sessionHistory, type SessionRow } from "../api";
import { download, reportCsv, type ReportLine } from "../csv";
import { money, tokens } from "../format";
import { InfoTip } from "../components/InfoTip";
import { SearchSelect } from "../components/SearchSelect";
import { useProjectOptions } from "../features/projectOptions";

const RATE_KEY = "agentpulse.reportRate";
type Range = "this" | "last" | "30" | "custom";
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function span(range: Range, from: string, to: string): [Date, Date] {
  const now = new Date();
  if (range === "this") return [new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 1)];
  if (range === "last") return [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 1)];
  if (range === "30") return [new Date(day(now).getTime() - 29 * 86400000), new Date(day(now).getTime() + 86400000)];
  const a = from ? new Date(`${from}T00:00:00`) : new Date(0);
  const b = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86400000) : new Date(8640000000000000);
  return [a, b];
}

/** Hours, spend and sessions per project for a date range: something to send a client or file with an expense report. */
export function ReportView() {
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState("");
  const [range, setRange] = useState<Range>("this");
  const [from, setFrom] = useState(iso(new Date(Date.now() - 6 * 86400000)));
  const [to, setTo] = useState(iso(new Date()));
  const [project, setProject] = useState("");
  const [rate, setRate] = useState(() => Number(localStorage.getItem(RATE_KEY)) || 0);
  const [detail, setDetail] = useState(false);
  useEffect(() => { sessionHistory().then(setRows).catch((e) => setError(String(e))); }, []);
  useEffect(() => { try { localStorage.setItem(RATE_KEY, String(rate)); } catch { /* preference just won't persist */ } }, [rate]);

  const [a, b] = span(range, from, to);
  const inRange = useMemo(() => (rows ?? []).filter((r) => { const t = new Date(r.last_active); return t >= a && t < b && !r.marks.archived; }), [rows, range, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const projects = [...new Set(inRange.map((r) => r.project))].sort();
  const options = useProjectOptions(projects);
  const shown = inRange.filter((r) => !project || r.project === project).sort((x, y) => y.last_active.localeCompare(x.last_active));
  const lines: ReportLine[] = useMemo(() => {
    const by = new Map<string, ReportLine>();
    for (const r of shown) {
      const l = by.get(r.project) ?? { project: r.project, sessions: 0, hours: 0, requests: 0, tokens: 0, cost: 0, credits: 0, billable: 0 };
      l.sessions += 1;
      l.hours += r.active_secs / 3600;
      l.requests += r.requests;
      l.tokens += r.tokens;
      if (r.provider === "copilot") l.credits += r.ai_credits?.used ?? 0;
      else l.cost += r.cost;
      l.billable = l.hours * rate;
      by.set(r.project, l);
    }
    return [...by.values()].sort((x, y) => y.hours - x.hours);
  }, [shown, rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = lines.reduce((t, l) => ({ sessions: t.sessions + l.sessions, hours: t.hours + l.hours, requests: t.requests + l.requests, tokens: t.tokens + l.tokens, cost: t.cost + l.cost, credits: t.credits + l.credits, billable: t.billable + l.billable }), { sessions: 0, hours: 0, requests: 0, tokens: 0, cost: 0, credits: 0, billable: 0 });
  const label = { this: "This month", last: "Last month", "30": "Last 30 days", custom: `${from} to ${to}` }[range];

  if (error) return <p className="callout callout-error" role="alert">{error}</p>;
  if (!rows) return <div className="loading"><span className="loading-bar" /></div>;
  return (
    <div className="report">
      <section className="card report-controls no-print">
        <label>Period
          <select value={range} onChange={(e) => setRange(e.target.value as Range)}>
            <option value="this">This month</option><option value="last">Last month</option><option value="30">Last 30 days</option><option value="custom">Custom…</option>
          </select>
        </label>
        {range === "custom" && <><label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></>}
        <label>Project
          <SearchSelect label="Project" value={project} onChange={setProject} options={[{ value: "", label: "All projects" }, ...options]} />
        </label>
        <label>Hourly rate
          <input type="number" min={0} step={1} value={rate || ""} placeholder="Optional" onChange={(e) => setRate(Math.max(0, Number(e.target.value) || 0))} />
        </label>
        <div className="report-actions">
          <button type="button" className="ghost" disabled={lines.length === 0} onClick={() => download(`jharoka-report-${iso(new Date())}.csv`, reportCsv(lines, shown, rate))}>Download CSV</button>
          <button type="button" className="primary" disabled={lines.length === 0} onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      </section>

      <section className="card report-sheet">
        <header className="report-head">
          <div><h2>Agent work report</h2><p className="muted">{label}{project ? ` · ${project}` : ""}</p></div>
          <InfoTip label="How this report is worked out" align="right">
            Sessions count in the period of their last activity. Active time is time the agent was working, with breaks over 10 minutes left out. API cost is an estimate at list prices. Copilot is shown in AI credits (1 credit = $0.01), not dollars. Only history the agents still keep on this computer is included.
          </InfoTip>
        </header>
        {lines.length === 0 ? <p className="muted">No sessions in this period.</p> : (
          <>
            <table className="report-table">
              <thead><tr><th>Project</th><th>Sessions</th><th>Active hours</th><th>Requests</th><th>Tokens</th><th>API cost</th><th>Copilot credits</th>{rate > 0 && <th>Billable</th>}</tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.project}><th scope="row">{l.project}</th><td>{l.sessions}</td><td>{l.hours.toFixed(1)}</td><td>{l.requests.toLocaleString()}</td><td>{tokens(l.tokens)}</td><td>{l.cost ? money(l.cost) : "—"}</td><td>{l.credits ? l.credits.toFixed(1) : "—"}</td>{rate > 0 && <td>{money(l.billable)}</td>}</tr>
                ))}
              </tbody>
              <tfoot><tr><th scope="row">Total</th><td>{total.sessions}</td><td>{total.hours.toFixed(1)}</td><td>{total.requests.toLocaleString()}</td><td>{tokens(total.tokens)}</td><td>{total.cost ? money(total.cost) : "—"}</td><td>{total.credits ? total.credits.toFixed(1) : "—"}</td>{rate > 0 && <td>{money(total.billable)}</td>}</tr></tfoot>
            </table>
            <button type="button" className="link-btn no-print" aria-expanded={detail} onClick={() => setDetail(!detail)}>{detail ? "Hide the session list" : `Show the ${shown.length} sessions`}</button>
            {(detail) && (
              <table className="report-table report-detail">
                <thead><tr><th>Last active</th><th>Project</th><th>Session</th><th>Agent</th><th>Hours</th><th>Cost</th></tr></thead>
                <tbody>{shown.map((r) => <tr key={r.id}><td>{new Date(r.last_active).toLocaleDateString()}</td><td>{r.project}</td><th scope="row">{r.title}</th><td>{r.provider}</td><td>{(r.active_secs / 3600).toFixed(1)}</td><td>{r.provider === "copilot" ? `${(r.ai_credits?.used ?? 0).toFixed(1)} cr` : money(r.cost)}</td></tr>)}</tbody>
              </table>
            )}
          </>
        )}
      </section>
    </div>
  );
}
