import { useEffect, useState } from "react";
import { tokens, money } from "../../format";
import { packsChecks, packsView, type AgentTask, type PacksView } from "../../api";

export function WorkflowTab({ task, project }: { task: AgentTask | null; project: string }) {
  const [view, setView] = useState<PacksView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    packsView(project).then((v) => live && setView(v)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [project]);

  const approve = (id: string, on: boolean) => {
    if (!view) return;
    const ids = view.checks.filter((c) => (c.id === id ? on : c.approved)).map((c) => c.id);
    packsChecks(project, ids).then(() => packsView(project)).then(setView).catch((e) => setError(String(e)));
  };

  if (!view) return <p className="ck-insp-empty sh-s sh-t3">{error || "Loading…"}</p>;
  const workflow = task?.workflow;

  return (
    <div className="ck-workflow">
      {error && <p className="ck-plug-note sh-s" role="alert">{error}</p>}
      <p className="ck-plug-note sh-s">Your team, rules and tools are set on the Studio page.</p>
      {view && view.checks.length > 0 && (
        <fieldset className="ck-workflow-group">
          <legend className="sh-cap">Checks to run after each change</legend>
          <p className="ck-plug-note sh-s">These run this project's own code on your computer. Tick only what you trust.</p>
          {view.checks.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={c.approved} onChange={(e) => approve(c.id, e.target.checked)} />
              <code>{c.command}</code>
            </label>
          ))}
        </fieldset>
      )}
      {task && task.advice.length > 0 && <ul className="ck-workflow-results sh-s" role="status">{task.advice.map((a) => <li key={a}>{a}</li>)}</ul>}
      {task && task.turns.length > 0 && (
        <section>
          <span className="sh-cap">Tokens per turn</span>
          <table className="ck-workflow-turns sh-s">
            <thead><tr><th>Turn</th><th>New</th><th>Reused</th><th>Out</th><th>Cost</th></tr></thead>
            <tbody>
              {task.turns.map((t, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{t.input == null ? "n/a" : tokens(t.input)}</td>
                  <td>{t.cached == null ? "n/a" : tokens(t.cached)}</td>
                  <td>{t.output == null ? "n/a" : tokens(t.output)}</td>
                  <td>{t.cost_usd == null ? "n/a" : money(t.cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ck-plug-note sh-s">“n/a” means the agent did not report it. Only Claude reports a cost estimate.</p>
        </section>
      )}
      {workflow && (
        <section>
          <span className="sh-cap">This chat</span>
          <p className="ck-plug-note sh-s">Treated as a {workflow.size} task{workflow.failed ? ". Checks failed." : "."}{workflow.skills.length > 0 && ` Skills: ${workflow.skills.join(", ")}.`}{workflow.tools.length > 0 && ` Tools: ${workflow.tools.join(", ")}.`}</p>
          {workflow.results.length > 0 && <ul className="ck-workflow-results sh-s">{workflow.results.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        </section>
      )}
    </div>
  );
}
