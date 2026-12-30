import { useEffect, useRef, useState, type ReactNode } from "react";
import { getSettings, packsView, saveSettings, studioGet, studioSave, studioView, type PackSettings, type PacksView, type Settings, type Studio, type StudioTool } from "../api";
import { PackList } from "../components/cockpit/PackList";
import { EditIcon, ListIcon, PlugIcon, SearchIcon, SlidersIcon } from "../components/Icons";
import { RunDiagram } from "../components/studio/RunDiagram";
import { Feature, Row, Tile } from "../components/studio/Shelf";
import { Switch } from "../components/studio/Switch";
import { RULE_IDEAS, prettyName } from "../features/studio";

const PAGE = 24;
const FEATURED = 3;
type Panel = "" | "rules" | "tools" | "tasks" | "habits";

export function StudioView() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [tools, setTools] = useState<StudioTool[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [packsInfo, setPacksInfo] = useState<PacksView | null>(null);
  const [rules, setRules] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [panel, setPanel] = useState<Panel>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dock = useRef<HTMLDivElement>(null);
  const fail = (e: unknown) => setError(String(e));

  const loadPacks = () => packsView("").then(setPacksInfo).catch(fail);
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
    getSettings().then((s) => saveSettings({ ...s, packs: { ...s.packs, ...patch } })).then((next) => { setSettings(next); loadPacks(); }).catch(fail);
  };
  const get = (id: string) => {
    setBusy(true);
    setError("");
    studioGet(id).then(loadTools).catch(fail).finally(() => setBusy(false));
  };
  const show = (next: Panel) => {
    if (studio && rules !== studio.rules) save({});
    setPanel(next);
  };
  const close = useRef(() => {});
  close.current = () => show("");
  useEffect(() => {
    if (!panel) return;
    const out = (e: Event) => { if (!dock.current?.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    window.addEventListener("mousedown", out);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", out); window.removeEventListener("keydown", key); };
  }, [panel]);

  if (!studio || !settings) return <p className="muted">{error || "Loading…"}</p>;
  const packs = settings.packs;
  const mine = studio.tools;
  const added = tools.filter((t) => mine.includes(t.id));
  const words = search.trim().toLowerCase();
  const categories = [...new Set(tools.map((t) => t.category).filter(Boolean))].filter((c) => tools.filter((t) => t.category === c).length >= 5).sort();
  const found = tools
    .filter((t) => (!category || t.category === category) && (!words || `${t.name} ${t.description}`.toLowerCase().includes(words)))
    .sort((a, b) => Number(mine.includes(b.id)) - Number(mine.includes(a.id)) || b.installs - a.installs);
  const rulesOn = rules.split("\n").filter((r) => r.trim()).length;
  const installed = packsInfo?.installed ?? [];
  const habits = [packs.save_tokens && "Short answers", packs.no_comments && "no comments"].filter(Boolean).join(", ") || "None";
  const tokens = (packsInfo?.preamble_tokens ?? 0) + Math.ceil(rules.length / 4) + added.reduce((sum, t) => sum + (t.tokens ?? 0), 0);
  const tool = (t: StudioTool) => ({ tool: t, on: mine.includes(t.id), busy, onGet: () => get(t.id), onToggle: () => save({ tools: mine.includes(t.id) ? mine.filter((x) => x !== t.id) : [...mine, t.id] }) });
  const item = (id: Panel, icon: ReactNode, title: string, note: string) => (
    <button type="button" className="st-item" aria-expanded={panel === id} onClick={() => show(panel === id ? "" : id)}>
      {icon}<span><b>{title}</b><span className="sh-s sh-t3">{note}</span></span>
    </button>
  );

  return (
    <div className="st">
      {error && <p className="callout callout-error" role="alert">{error}</p>}
      <section>
        <div className="st-title">
          <h2>What happens after you press Send</h2>
          <span className="sh-s sh-t3">Switch a stop off and your chat goes around it.</span>
        </div>
        <RunDiagram studio={studio} active={packs.auto} onTeam={(team) => save({ team })} onWhen={(when) => save({ when: when as Studio["when"] })} />
      </section>

      <section className="st-shelf">
        <div className="st-title st-find">
          <h2>Tools for your chats</h2>
          <label className="st-search">
            <SearchIcon size={15} />
            <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder="Search, e.g. video, database, design" aria-label="Search tools" />
            <span className="sh-s sh-t3">{tools.length} tools</span>
          </label>
        </div>
        <p className="sh-s sh-t3">Used in Claude chats started here, not in your terminal or editor.</p>
        <div className="st-cats" role="group" aria-label="Category">
          {["", ...categories].map((c) => (
            <button key={c || "all"} type="button" aria-pressed={category === c} onClick={() => { setCategory(c); setShown(PAGE); }}>{c || "for you"}</button>
          ))}
        </div>
        {tools.length === 0 && <p className="muted">No catalog found. Open Plugins in a Claude chat once so Claude Code downloads it.</p>}
        {tools.length > 0 && found.length === 0 && <p className="muted">Nothing matches.</p>}
        <div className="st-features">{found.slice(0, FEATURED).map((t) => <Feature key={t.id} {...tool(t)} />)}</div>
        <div className="st-rows">{found.slice(FEATURED, shown).map((t) => <Row key={t.id} {...tool(t)} />)}</div>
        {found.length > shown && <button type="button" className="sh-btn" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      </section>

      <div className="st-dock" ref={dock}>
        {panel && (
          <div className="st-panel st-own">
            {panel === "rules" && (
              <>
                <p className="sh-s sh-t3">Turn on what you always say. Every new chat started in Jharoka reads it.</p>
                <div className="st-chips">
                  {RULE_IDEAS.map(([label, line]) => {
                    const on = rules.includes(line);
                    const next = on ? rules.split("\n").filter((r) => r.trim() !== line).join("\n").trim() : `${rules.trim()}\n${line}`.trim();
                    return <button key={label} type="button" className="st-chip" title={line} aria-pressed={on} onClick={() => { setRules(next); save({ rules: next }); }}>{label}</button>;
                  })}
                </div>
                <textarea className="sh-input st-rules" maxLength={4000} value={rules} onChange={(e) => setRules(e.target.value)} onBlur={() => rules !== studio.rules && save({})} aria-label="Your rules, in your own words" placeholder="Add your own, one per line. e.g. We use pnpm. Explain things in plain words." />
                <span className="sh-s sh-t3">About {Math.ceil(rules.length / 4)} tokens a chat.</span>
              </>
            )}
            {panel === "tools" && (
              <>
                {added.length === 0 && <p className="sh-s sh-t3">No tools added yet. Press Add on any tool.</p>}
                {added.map((t) => (
                  <div key={t.id} className="st-line">
                    <Tile category={t.category} />
                    <span className="sh-grow">{prettyName(t.name)}</span>
                    <span className="sh-s sh-t3">{t.tokens?.toLocaleString("en-US") ?? "cost unknown"}</span>
                    <button type="button" className="sh-btn" onClick={tool(t).onToggle}>Remove</button>
                  </div>
                ))}
              </>
            )}
            {panel === "tasks" && (
              <>
                <p className="sh-s sh-t3">Read only when a task calls for them, so they cost nothing otherwise.</p>
                <PackList installed={installed} onChange={loadPacks} />
              </>
            )}
            {panel === "habits" && (
              <>
                <Switch on={packs.no_comments} disabled={!packs.auto} onChange={(no_comments) => change({ no_comments })}>No new code comments</Switch>
                <Switch on={packs.save_tokens} disabled={!packs.auto} onChange={(save_tokens) => change({ save_tokens })}>Save tokens: read less, answer short</Switch>
              </>
            )}
          </div>
        )}
        <Switch on={packs.auto} onChange={(auto) => change({ auto })}><span><b>Your setup</b><span className="sh-s sh-t3">in every new chat</span></span></Switch>
        {item("rules", <EditIcon size={16} />, "Rules", `${rulesOn} on`)}
        {item("tools", <PlugIcon size={16} />, "Tools", `${mine.length} added`)}
        {item("tasks", <ListIcon size={16} />, "For some tasks", `${installed.filter((p) => p.enabled).length} on`)}
        {item("habits", <SlidersIcon size={16} />, "Habits", habits)}
        <span className="st-total" title={added.some((t) => t.tokens == null) ? "Plus some tools with no measured cost" : "An estimate"}>
          <b>{packs.auto ? tokens.toLocaleString("en-US") : 0}</b>
          <span className="sh-s sh-t3">tokens a chat</span>
        </span>
      </div>
    </div>
  );
}
