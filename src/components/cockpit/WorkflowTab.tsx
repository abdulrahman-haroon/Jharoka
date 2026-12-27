import { useEffect, useState } from "react";
import { tokens, money } from "../../format";
import { PackList } from "./PackList";
import { getSettings, packsChecks, packsView, saveSettings, type AgentTask, type PackSettings, type PacksView, type Settings } from "../../api";

const PRESETS = [["quick", "Quick"], ["balanced", "Balanced"], ["rigorous", "Rigorous"]] as const;

export function WorkflowTab({ task, project }: { task: AgentTask | null; project: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<PacksView | null>(null);
  const [error, setError] = useState("");
  const packs = settings?.packs;

  useEffect(() => {
    let live = true;
    getSettings().then((s) => live && setSettings(s)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    packsView(project).then((v) => live && setView(v)).catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, [project, packs?.no_comments]);

  const change = (patch: Partial<PackSettings>) => {
    getSettings()
      .then((s) => saveSettings({ ...s, packs: { ...s.packs, ...patch } }))
      .then(setSettings)
      .catch((e) => setError(String(e)));
  };

  const approve = (id: string, on: boolean) => {
    if (!view) return;
    const ids = view.checks.filter((c) => (c.id === id ? on : c.approved)).map((c) => c.id);
    packsChecks(project, ids).then(() => packsView(project)).then(setView).catch((e) => setError(String(e)));
  };

  if (!packs) return <p className="ck-insp-empty sh-s sh-t3">{error || "Loading…"}</p>;
  const workflow = task?.workflow;

  return (
    <div className="ck-workflow">
      {error && <p className="ck-plug-note sh-s" role="alert">{error}</p>}
      <div className="ck-new-check">
        <label>
          <input type="checkbox" checked={packs.auto} onChange={(e) => change({ auto: e.target.checked })} />
          <span>Auto workflow for new chats</span>
        </label>
      </div>
      {packs.auto && (
        <>
          <fieldset className="ck-workflow-group">
            <legend className="sh-cap">Preset</legend>
            {PRESETS.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="packs-preset" checked={packs.preset === value} onChange={() => change({ preset: value })} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <div className="ck-new-check">
            <label>
              <input type="checkbox" checked={packs.no_comments} onChange={(e) => change({ no_comments: e.target.checked })} />
              <span>No new code comments</span>
            </label>
          </div>
          {view && <p className="ck-plug-note sh-s">Adds about {view.preamble_tokens} tokens of instructions to each new chat. Changes here apply to new chats.</p>}
        </>
      )}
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
      {packs.auto && view && <PackList installed={view.installed} onChange={() => packsView(project).then(setView).catch((e) => setError(String(e)))} />}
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
          <p className="ck-plug-note sh-s">Treated as a {workflow.size} task{workflow.failed ? ". Checks failed." : "."}{workflow.skills.length > 0 && ` Skills: ${workflow.skills.join(", ")}.`}</p>
          {workflow.results.length > 0 && <ul className="ck-workflow-results sh-s">{workflow.results.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        </section>
      )}
    </div>
  );
}
