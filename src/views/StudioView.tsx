import { useEffect, useState } from "react";
import { getSettings, packsView, saveSettings, studioGet, studioSave, studioView, type InstalledPack, type PackSettings, type Settings, type Studio, type StudioTool } from "../api";
import { PackList } from "../components/cockpit/PackList";
import { Switch } from "../components/studio/Switch";
import { ToolCard } from "../components/studio/ToolCard";
import { ROLES, RULE_IDEAS, prettyName } from "../features/studio";

const PAGE = 24;
const ASK = [["always", "Every message"], ["big", "Bigger tasks only"], ["never", "Never"]] as const;

export function StudioView() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [tools, setTools] = useState<StudioTool[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [installed, setInstalled] = useState<InstalledPack[]>([]);
  const [rules, setRules] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(String(e));

  const loadPacks = () => packsView("").then((v) => setInstalled(v.installed)).catch(fail);
  const loadTools = () => studioView().then((v) => { setStudio(v.studio); setTools(v.tools); setRules(v.studio.rules); }).catch(fail);
  useEffect(() => {
    loadTools();
    loadPacks();
    getSettings().then(setSettings).catch(fail);
  }, []);

  const save = (patch: Partial<Studio>) => {
    if (!studio) return;
    setError("");
    studioSave({ ...studio, rules, ...patch }).then((next) => { setStudio(next); setRules(next.rules); }).catch(fail);
  };
  const change = (patch: Partial<PackSettings>) => {
    getSettings().then((s) => saveSettings({ ...s, packs: { ...s.packs, ...patch } })).then(setSettings).catch(fail);
  };
  const get = (id: string) => {
    setBusy(true);
    setError("");
    studioGet(id).then(loadTools).catch(fail).finally(() => setBusy(false));
  };

  if (!studio || !settings) return <p className="muted">{error || "Loading…"}</p>;
  const packs = settings.packs;
  const mine = studio.tools;
  const added = tools.filter((t) => mine.includes(t.id));
  const words = search.trim().toLowerCase();
  const categories = [...new Set(tools.map((t) => t.category).filter(Boolean))].filter((c) => tools.filter((t) => t.category === c).length >= 5).sort();
  const found = tools
    .filter((t) => (!category || t.category === category) && (!words || `${t.name} ${t.description}`.toLowerCase().includes(words)))
    .sort((a, b) => Number(mine.includes(b.id)) - Number(mine.includes(a.id)) || b.installs - a.installs);

  return (
    <div className="st">
      {error && <p className="callout callout-error" role="alert">{error}</p>}
      <p className="muted">These are your defaults. When you start a task, a pop-up shows them and suggests tools for that task.</p>
      <div className="st-switches">
        <Switch on={packs.auto} onChange={(auto) => change({ auto })}>Use my setup in every new chat</Switch>
        <Switch on={packs.no_comments} disabled={!packs.auto} onChange={(no_comments) => change({ no_comments })}>No new code comments</Switch>
        <Switch on={packs.save_tokens} disabled={!packs.auto} onChange={(save_tokens) => change({ save_tokens })}>Save tokens: read less, answer short</Switch>
      </div>

      <section>
        <h2>When should the pop-up appear?</h2>
        <div className="sh-switch" role="group" aria-label="When to ask">
          {ASK.map(([value, label]) => <button key={value} type="button" disabled={!packs.auto} aria-pressed={studio.when === value} onClick={() => save({ when: value })}>{label}</button>)}
        </div>
        <span className="sh-s sh-t3">Very short replies such as “yes, go on” are sent straight away.</span>
      </section>

      {studio.tools.length > 0 && <p className="st-info sh-s">Your added tools put about {added.reduce((sum, t) => sum + (t.tokens ?? 0), 0).toLocaleString("en-US")} tokens into every new chat{added.some((t) => t.tokens == null) ? ", plus some with no measured cost" : ""}.</p>}

      <section>
        <h2>Your rules</h2>
        <p className="muted">Turn on what you always say. Every new chat started in Jharoka reads it.</p>
        <div className="st-cards">
          {RULE_IDEAS.map(([label, line]) => {
            const on = rules.includes(line);
            const next = on ? rules.split("\n").filter((r) => r.trim() !== line).join("\n").trim() : `${rules.trim()}\n${line}`.trim();
            return (
              <button key={label} type="button" className={`st-pick${on ? " st-on" : ""}`} aria-pressed={on} onClick={() => { setRules(next); save({ rules: next }); }}>
                <b>{label}</b>
                <span className="sh-s sh-t2">{line}</span>
                <span className="sh-s">{on ? "✓ On" : "Off"}</span>
              </button>
            );
          })}
        </div>
        <textarea className="sh-input st-rules" maxLength={4000} value={rules} onChange={(e) => setRules(e.target.value)} onBlur={() => rules !== studio.rules && save({})} aria-label="Your rules, in your own words" placeholder="Add your own, one per line. e.g. We use pnpm. Explain things in plain words." />
        <span className="sh-s sh-t3">About {Math.ceil(rules.length / 4)} tokens a chat.</span>
      </section>

      <section className="st-own">
        <h2>Instructions for one kind of task</h2>
        <p className="muted">Read only when a task calls for them, so they cost nothing otherwise.</p>
        <PackList installed={installed} onChange={loadPacks} />
      </section>

      <section>
        <h2>Your team</h2>
        <div className="st-cards">
          {ROLES.map(([id, name, about]) => {
            const on = studio.team.includes(id);
            return (
              <button key={id} type="button" className={`st-pick${on ? " st-on" : ""}`} aria-pressed={on} onClick={() => save({ team: on ? studio.team.filter((r) => r !== id) : [...studio.team, id] })}>
                <b>{name}</b>
                <span className="sh-s sh-t2">{about}</span>
                <span className="sh-s">{on ? "✓ On" : "Off"}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h2>Tools</h2>
        <p className="muted">From the Claude Code catalog on this computer. What you add is used in Claude chats started here, not in your terminal or editor.{mine.length > 0 && ` Added: ${mine.map((id) => prettyName(id.split("@")[0])).join(", ")}.`}</p>
        <div className="st-filter">
          <input type="search" className="sh-input" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder={`Search ${tools.length} tools, e.g. video, database, design`} aria-label="Search tools" />
        </div>
        <div className="st-chips" role="group" aria-label="Category">
          {["", ...categories].map((c) => (
            <button key={c || "all"} type="button" className="st-chip" aria-pressed={category === c} onClick={() => { setCategory(c); setShown(PAGE); }}>{c || "all"}</button>
          ))}
        </div>
        {tools.length === 0 && <p className="muted">No catalog found. Open Plugins in a Claude chat once so Claude Code downloads it.</p>}
        <div className="st-grid">
          {found.slice(0, shown).map((t) => (
            <ToolCard key={t.id} tool={t} on={mine.includes(t.id)} busy={busy} onGet={() => get(t.id)} onToggle={() => save({ tools: mine.includes(t.id) ? mine.filter((x) => x !== t.id) : [...mine, t.id] })} />
          ))}
        </div>
        {found.length > shown && <button type="button" className="sh-btn" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      </section>

    </div>
  );
}
