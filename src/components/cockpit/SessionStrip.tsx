import { modelName } from "../../features/models";
import { tokens } from "../../format";
import { ModelSelect } from "./ModelSelect";

const MODES: Record<string, string> = { default: "Asks before commands", acceptEdits: "Edits allowed", plan: "Plan only", bypassPermissions: "No prompts" };

type Props = {
  model: string;
  picked: string;
  context: number | null;
  contextTokens: number | null;
  mode: string;
  applies: "now" | "next";
  onPick: (id: string) => void;
};

export function SessionStrip({ model, picked, context, contextTokens, mode, applies, onPick }: Props) {
  return (
    <div className="ck-strip sh-s" aria-label="Session">
      <span className="ck-strip-item" title={applies === "now" ? "Applies from your next message" : "Used when you continue this conversation"}>
        <ModelSelect model={model} picked={picked} onPick={onPick} />
        {picked ? <span className="sh-t3">{applies === "now" ? "next message" : "when you continue"}</span> : <span className="sh-t3">{modelName(model)}</span>}
      </span>
      {context != null && (
        <span className="ck-strip-item" title="Estimated share of the context window in use">
          Context
          <span className={`orbit-track ck-strip-meter ${context >= 85 ? "orbit-track-high" : ""}`}><i style={{ width: `${Math.min(100, context)}%` }} /></span>
          {context}%{contextTokens ? ` · ${tokens(contextTokens)}` : ""}
        </span>
      )}
      {mode && <span className="ck-strip-item" title="Permission mode of this conversation">{MODES[mode] ?? mode}</span>}
    </div>
  );
}
