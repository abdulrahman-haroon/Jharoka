import type { StudioTool } from "../../api";
import { ART, costLabel, installsLabel, prettyName, runsCode } from "../../features/studio";

export function ToolArt({ category }: { category: string }) {
  const [from, to] = ART[category] ?? ["#26272b", "#55585f"];
  return (
    <div className="st-art" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }} aria-hidden="true">
      <span>{category || "tool"}</span>
    </div>
  );
}

type Props = { tool: StudioTool; on: boolean; busy: boolean; onToggle: () => void; onGet: () => void };

export function ToolCard({ tool, on, busy, onToggle, onGet }: Props) {
  const code = runsCode(tool);
  return (
    <article className={`st-card${on || tool.always ? " st-on" : ""}`}>
      <ToolArt category={tool.category} />
      <div className="st-card-body">
        <h3>{prettyName(tool.name)}</h3>
        <p className="sh-t2">{tool.description}</p>
        {code.length > 0 && <p className="st-warn sh-s">Adds {code.join(" and ")} on your computer.</p>}
        <div className="st-card-foot">
          <span className="sh-s sh-t3">{installsLabel(tool.installs)}<br />{costLabel(tool)}</span>
          {tool.always ? <span className="sh-s sh-t3" title="It is switched on in Claude itself, so every chat already has it.">Always on in Claude</span>
            : tool.ready ? <button type="button" className={`sh-btn${on ? "" : " sh-pri"}`} aria-pressed={on} disabled={busy} onClick={onToggle}>{on ? "✓ Added" : "Add"}</button>
              : <button type="button" className="sh-btn" disabled={busy} onClick={onGet} title="Claude Code downloads it and leaves it switched off outside Jharoka.">Download</button>}
        </div>
      </div>
    </article>
  );
}
