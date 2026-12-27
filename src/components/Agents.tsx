import type { Agent, Provider } from "../api";
import { since } from "../format";
import { AgentsIcon, CheckIcon, SpinIcon } from "./Icons";

const PROVIDER: Record<Provider, string> = { claude: "Claude", codex: "Codex", copilot: "Copilot" };
export const providerName = (p: Provider) => PROVIDER[p] ?? p;

const MARK: Record<Provider, React.ReactNode> = {
  claude: <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4" />,
  codex: <><path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" /><path d="M8.5 9l3 3-3 3M13 15h3" /></>,
  copilot: <><rect x="3" y="7" width="18" height="12" rx="6" /><path d="M9 12v2M15 12v2M8 7c0-4 8-4 8 0" /></>,
};

export const AgentIcon = ({ provider, size = 13 }: { provider: Provider; size?: number }) => (
  <svg className={`agi agi-${provider}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {MARK[provider]}
  </svg>
);

export const AgentName = ({ provider }: { provider: Provider }) => (
  <span className={`ck-ag ck-ag-${provider}`}><AgentIcon provider={provider} size={12} />{providerName(provider)}</span>
);

/** Which coding agent a session belongs to. Text label, color is only a hint. */
export const ProviderTag = ({ provider }: { provider: Provider }) => (
  <span className={`ptag ptag-${provider}`}><AgentIcon provider={provider} size={11} />{providerName(provider)}</span>
);

/** "2 running" chip for a session's sub-agents. */
export function AgentChip({ running, total }: { running: number; total: number }) {
  if (total === 0) return null;
  return (
    <span className={`achip ${running ? "achip-on" : ""}`} title={`${running} sub-agent${running === 1 ? "" : "s"} running, ${total} in the last 8 hours`}>
      <AgentsIcon size={12} />
      {running ? `${running} running` : `${total} done`}
    </span>
  );
}

/** Sub-agents of one session: running ones first, each with what it was asked to do. */
export function AgentList({ agents, total, now, compact = false }: { agents: Agent[]; total: number; now: number; compact?: boolean }) {
  const shown = compact ? agents.filter((a) => a.running) : agents;
  if (shown.length === 0) return null;
  const hidden = total - shown.length;
  return (
    <ul className={`agents ${compact ? "agents-compact" : ""}`} aria-label="Sub-agents">
      {shown.map((a) => (
        <li key={a.id} className={a.running ? "agent-on" : "agent-done"}>
          {a.running ? <SpinIcon size={12} /> : <CheckIcon size={12} />}
          <span className="agent-kind">{a.kind || "agent"}</span>
          <span className="agent-desc" title={a.description}>{a.description || (a.background ? "background task" : "task")}</span>
          <span className="agent-time">
            {a.background && <span className="agent-bg">bg</span>}
            {a.running ? (a.started ? since(a.started, now) : "") : a.last_active ? `${since(a.last_active, now)} ago` : ""}
          </span>
        </li>
      ))}
      {!compact && hidden > 0 && <li className="agent-more">+{hidden} more finished</li>}
    </ul>
  );
}
