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
  effort?: string;
  pickedEffort?: string;
  effortLocked?: boolean;
  onPick: (id: string) => void;
  onEffort?: (id: string) => void;
  onPlugins?: () => void;
};

export function SessionStrip({ model, picked, context, contextTokens, mode, applies, effort, pickedEffort, effortLocked, onPick, onEffort, onPlugins }: Props) {
  return (
    <div className="ck-strip sh-s" aria-label="Session">
      <span className="ck-strip-item" title={applies === "now" ? "Applies from your next message" : "Used when you continue this conversation"}>
        <ModelSelect model={model} picked={picked} effort={effort} pickedEffort={pickedEffort} onPick={onPick} onEffort={effortLocked ? undefined : onEffort} effortNote={effortLocked ? "Effort is set when a chat starts or is continued." : undefined} />
        {picked || pickedEffort ? <span className="sh-t3">{applies === "now" ? "model: next message" : "when you continue"}</span> : <span className="sh-t3">{modelName(model)}</span>}
      </span>
      {context != null && (
        <span className="ck-strip-item" title="How full the context window is. Claude Code compacts the chat a little before it is completely full, and shows the same thing as the space left until then.">
          Context
          <span className={`orbit-track ck-strip-meter ${context >= 85 ? "orbit-track-high" : ""}`}><i style={{ width: `${Math.min(100, context)}%` }} /></span>
          {context}% used · {Math.max(0, 100 - context)}% left{contextTokens ? ` · ${tokens(contextTokens)}` : ""}
        </span>
      )}
      {mode && <span className="ck-strip-item" title="Permission mode of this conversation">{MODES[mode] ?? mode}</span>}
      {onPlugins && <button type="button" className="ck-strip-item ck-strip-btn" title="See, turn on or off, and add Claude Code plugins" onClick={onPlugins}>Plugins</button>}
    </div>
  );
}
