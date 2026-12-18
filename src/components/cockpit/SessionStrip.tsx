import type { AgentTask } from "../../api";
import { modelName } from "../../features/models";
import { tokens } from "../../format";

const MODES: Record<string, string> = { default: "Asks before commands", acceptEdits: "Edits allowed", plan: "Plan only", bypassPermissions: "No prompts" };

export function SessionStrip({ task }: { task: AgentTask }) {
  const pct = task.context_pct;
  const mode = task.details.permission_mode;
  return (
    <div className="ck-strip sh-s" aria-label="Session">
      <span className="ck-strip-item" title="The model answering in this conversation">{modelName(task.model)}</span>
      {pct != null && (
        <span className="ck-strip-item" title="Estimated share of the context window in use">
          Context
          <span className={`orbit-track ck-strip-meter ${pct >= 85 ? "orbit-track-high" : ""}`}><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
          {pct}% · {tokens(task.context_tokens)}
        </span>
      )}
      {mode && <span className="ck-strip-item" title="Permission mode of this conversation">{MODES[mode] ?? mode}</span>}
    </div>
  );
}
