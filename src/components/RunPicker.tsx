import { useEffect, useState } from "react";
import { getSettings, type Provider } from "../api";
import { EFFORTS, effortName } from "../features/models";
import { AgentIcon, providerName } from "./Agents";
import { CopilotModelSelect, useCliModels } from "./cockpit/CopilotModelSelect";
import { ModelSelect, useClaudeModelName } from "./cockpit/ModelSelect";
import { SearchSelect } from "./SearchSelect";

export type RunAgent = "claude" | "codex" | "copilot" | "local";
export type Run = { agent: RunAgent; model: string; effort: string };

const VENDORS: Record<RunAgent, string> = { claude: "Anthropic", codex: "OpenAI", copilot: "GitHub", local: "" };
export const vendorOf = (agent: RunAgent) => VENDORS[agent];

export function defaultModel(agent: RunAgent) {
  if (agent === "claude") return "sonnet";
  if (agent === "local") return "";
  return localStorage.getItem(`agentpulse.${agent}Model`) || (agent === "copilot" ? "auto" : "");
}

export function useRunLabel() {
  const claude = useClaudeModelName();
  const codex = useCliModels("codex");
  const copilot = useCliModels("copilot");
  return ({ agent, model, effort }: Run) => {
    const named = (list: { id: string; name: string }[]) => list.find((m) => m.id === model)?.name ?? (model || "Default model");
    const name = agent === "claude" ? (model ? claude(model) : "Default model") : agent === "local" ? model.replace(/^local:/, "") : model === "auto" ? "Auto model" : named(agent === "codex" ? codex : copilot);
    return `${providerName(agent as Provider)} · ${name}${agent === "local" ? "" : ` · ${effortName(effort)} effort`}`;
  };
}

type Props = { label: string; value: Run; agents: RunAgent[]; onChange: (run: Run) => void; up?: boolean };

export function RunPicker({ label, value, agents, onChange, up = false }: Props) {
  const { agent, model, effort } = value;
  const codex = useCliModels("codex");
  const copilot = useCliModels("copilot");
  const [locals, setLocals] = useState<string[]>([]);
  useEffect(() => { if (agents.includes("local")) getSettings().then((s) => setLocals(s.local_models ?? []), () => {}); }, []);
  const levels = agent === "claude" ? null : (agent === "codex" ? codex : agent === "copilot" ? copilot : []).find((m) => m.id === model)?.efforts ?? [];
  const efforts = EFFORTS.filter((f) => !f.id || !levels || levels.includes(f.id));
  const pick = (next: string) => onChange({ agent, model: next, effort: agent === "claude" ? effort : "" });
  return (
    <div className="rp" role="group" aria-label={label}>
      <b>{label}</b>
      <div className="rp-f">
        <small>Agent</small>
        <SearchSelect className="sh-input" label={`${label}: agent`} value={agent} onChange={(v) => { const next = v as RunAgent; onChange({ agent: next, model: next === "local" ? `local:${locals[0] ?? ""}` : defaultModel(next), effort: "" }); }}
          options={agents.map((id) => ({ value: id, label: providerName(id as Provider), icon: <AgentIcon provider={id as Provider} /> }))} />
      </div>
      <div className="rp-f">
        <small>Model</small>
        {agent === "claude" ? <ModelSelect model="" picked={model} up={up} label={`${label}: model`} onPick={pick} />
          : agent === "local" ? <SearchSelect className="sh-input" label={`${label}: model`} value={model} onChange={pick} options={locals.map((n) => ({ value: `local:${n}`, label: n }))} />
          : <CopilotModelSelect agent={agent} value={model} seen={[]} up={up} onPick={pick} />}
      </div>
      <div className="rp-f">
        <small>Effort</small>
        {agent === "local" ? <span className="rp-fixed">Not used</span>
          : <SearchSelect className="sh-input" label={`${label}: effort`} value={effort} onChange={(v) => onChange({ agent, model, effort: v })} options={efforts.map((f) => ({ value: f.id, label: f.label }))} />}
      </div>
    </div>
  );
}

export function RunFacts({ label, agent, model, effort }: { label: string; agent: string; model: string; effort: string }) {
  return (
    <div className="rp rp-ro" role="group" aria-label={label}>
      <b>{label}</b>
      {[["Agent", agent], ["Model", model], ["Effort", effort]].map(([name, value]) => <div key={name} className="rp-f"><small>{name}</small><span className="rp-fixed">{value}</span></div>)}
    </div>
  );
}
