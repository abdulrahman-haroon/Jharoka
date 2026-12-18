import type { AgentTask, Dashboard } from "../api";
import { CommandCenter } from "../components/CommandCenter";
import { DailyBars, Heatmap } from "../components/Charts";
import { ProviderTag, providerName } from "../components/Agents";
import { StatusBadge } from "../components/StatusBadge";
import { ChartIcon, FolderIcon, ListIcon, PlusIcon, PrIcon, PulseIcon } from "../components/Icons";
import { GithubSnapshot } from "../components/GithubSnapshot";
import { useSessionRows, withinDays } from "../useSessionRows";
import { money, since, tokens } from "../format";

export type HomeDestination = "live" | "sessions" | "projects" | "insights" | "github" | "start" | "work";

const SHORTCUTS: { page: HomeDestination; title: string; detail: string; icon: React.ReactNode }[] = [
  { page: "sessions", title: "Sessions", detail: "Find past work", icon: <ListIcon /> },
  { page: "projects", title: "Projects", detail: "Explore your repos", icon: <FolderIcon /> },
  { page: "insights", title: "Insights", detail: "Understand usage", icon: <ChartIcon /> },
  { page: "github", title: "GitHub", detail: "Review activity", icon: <PrIcon /> },
  { page: "start", title: "New project", detail: "Start something new", icon: <PlusIcon /> },
];

export function HomeView({ data, tasks, onNavigate, onOpenSession }: { data: Dashboard; tasks: AgentTask[]; onNavigate: (page: HomeDestination) => void; onOpenSession: (id: string) => void }) {
  const needs = Math.max(data.needs_you, data.approvals.length);
  const recent = [...data.sessions].sort((a, b) => Date.parse(b.last_active) - Date.parse(a.last_active)).slice(0, 4);
  const week = data.daily.slice(-7);
  const weekCost = week.reduce((sum, day) => sum + day.cost, 0);
  const { rows, error } = useSessionRows();
  const sessions = withinDays(rows ?? [], 30);
  const providers = (["claude", "copilot", "codex"] as const).map((provider) => ({ provider, count: sessions.filter((s) => s.provider === provider).length })).filter((p) => p.count > 0);
  const count = providers.reduce((sum, p) => sum + p.count, 0);
  let offset = 0;
  return (
    <div className="home">
      <CommandCenter data={data} tasks={tasks} onWorkspace={() => onNavigate("work")} onLive={() => onNavigate("live")} />
      <section className="card home-status">
        <div className="home-status-copy">
          <span className="home-eyebrow"><PulseIcon size={14} /> Your agents</span>
          <h2>{needs ? `${needs} ${needs === 1 ? "session needs" : "sessions need"} your attention` : data.working ? `${data.working} ${data.working === 1 ? "session is" : "sessions are"} working` : "Everything is quiet"}</h2>
          <p>Every agent on this computer, not only the ones started here.</p>
          <button type="button" className="primary" onClick={() => onNavigate("live")}>Open live view <span aria-hidden="true">→</span></button>
        </div>
        <div className="home-metrics">
          <div><span>Needs you</span><strong>{needs}</strong></div>
          <div><span>Working</span><strong>{data.working}</strong></div>
          <div><span>Sub-agents</span><strong>{data.agents_running}</strong></div>
        </div>
      </section>

      <div className="home-columns">
        <section className="card home-usage">
          <div className="home-section-head">
            <div><h2>Usage at a glance</h2><p>Estimated API cost from local agent logs</p></div>
            <button type="button" className="back-link" onClick={() => onNavigate("insights")}>Insights →</button>
          </div>
          <div className="home-usage-values">
            <div><span>Today</span><strong>{money(data.today_cost)}</strong><small>{tokens(data.today_tokens)} tokens</small></div>
            <div><span>Last 7 days</span><strong>{money(weekCost)}</strong><small>estimated cost</small></div>
          </div>
          <DailyBars days={week} height={125} />
        </section>
        <section className="card home-recent">
          <div className="home-section-head">
            <div><h2>Recent sessions</h2><p>From the live board</p></div>
            <button type="button" className="back-link" onClick={() => onNavigate("sessions")}>All sessions →</button>
          </div>
          {recent.length === 0 ? <p className="home-empty">No recent sessions. Start an agent to see its work here.</p> : (
            <ul className="home-session-list">
              {recent.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => onOpenSession(s.id)}>
                    <span className="home-session-main"><strong>{s.title}</strong><span>{s.project} · {since(s.last_active)} ago</span></span>
                    <span className="home-session-meta"><ProviderTag provider={s.provider} /><StatusBadge state={s.state} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <GithubSnapshot days={30} onOpen={() => onNavigate("github")} />

      <div className="home-columns">
        <section className="card">
          <div className="home-section-head"><div><h2>Sessions by agent</h2><p>Active in the last 30 days · local history</p></div><button type="button" className="back-link" onClick={() => onNavigate("sessions")}>Sessions →</button></div>
          {error ? <p className="callout callout-error" role="alert">Couldn't load session history: {error}</p> : !rows ? <p className="muted home-empty">Loading sessions…</p> : count === 0 ? <p className="home-empty">No sessions in this period yet.</p> : (
            <div className="home-composition">
              <div className="home-donut">
                <svg viewBox="0 0 100 100" role="img" aria-label={`${count} sessions by agent`}>
                  <circle className="home-donut-track" cx="50" cy="50" r="39" />
                  {providers.map((p, i) => {
                    const start = offset;
                    const share = p.count / count;
                    offset += share;
                    return <circle key={p.provider} className="home-donut-segment" cx="50" cy="50" r="39" pathLength="100" strokeDasharray={`${share * 100} ${100 - share * 100}`} strokeDashoffset={-start * 100} style={{ opacity: 1 - i * 0.26 }}><title>{providerName(p.provider)}: {p.count} sessions</title></circle>;
                  })}
                </svg>
                <span><strong>{count}</strong><small>sessions</small></span>
              </div>
              <ul className="home-legend">{providers.map((p, i) => <li key={p.provider}><span className="home-legend-dot" style={{ opacity: 1 - i * 0.26 }} /><ProviderTag provider={p.provider} /><strong>{p.count}</strong><span>{Math.round(p.count / count * 100)}%</span></li>)}</ul>
            </div>
          )}
        </section>
        <section className="card">
          <div className="home-section-head"><div><h2>When you work</h2><p>Requests by local time · last 30 days</p></div><button type="button" className="back-link" onClick={() => onNavigate("insights")}>Insights →</button></div>
          <Heatmap grid={data.heatmap} />
        </section>
      </div>

      <section className="home-shortcuts">
        <div className="home-section-head"><div><h2>Go to</h2><p>Jump back into your workspace</p></div></div>
        <div className="home-shortcut-grid">
          {SHORTCUTS.map((item) => (
            <button type="button" className="home-shortcut" key={item.page} onClick={() => onNavigate(item.page)}>
              <span className="home-shortcut-icon">{item.icon}</span>
              <span><strong>{item.title}</strong><small>{item.detail}</small></span>
              <span className="home-shortcut-arrow" aria-hidden="true">→</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
