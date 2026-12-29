import type { AgentTask } from "../api";
import { CopilotModelSelect } from "./cockpit/CopilotModelSelect";
import { ModelSelect } from "./cockpit/ModelSelect";

type Props = {
  agent: AgentTask["agent"];
  claude: string;
  onClaude: (id: string) => void;
  copilot: string;
  onCopilot: (id: string) => void;
  codex: string;
  onCodex: (id: string) => void;
  effort: string;
  onEffort: (id: string) => void;
  seen?: string[];
  up?: boolean;
};

export function AgentModel({ agent, claude, onClaude, copilot, onCopilot, codex, onCodex, effort, onEffort, seen = [], up = false }: Props) {
  if (agent === "claude") return <ModelSelect model="" picked={claude} allowDefault local up={up} effort={effort} pickedEffort={effort} onPick={onClaude} onEffort={onEffort} />;
  if (agent === "copilot") return <CopilotModelSelect value={copilot} seen={seen} up={up} effort={effort} onEffort={onEffort} onPick={onCopilot} />;
  return <CopilotModelSelect agent="codex" value={codex} seen={[]} up={up} effort={effort} onEffort={onEffort} onPick={onCodex} />;
}
