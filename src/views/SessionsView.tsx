import { useEffect, useMemo, useState } from "react";
import { focusSession, openSession, searchConversations, sessionHistory, setMarks, type Marks, type SessionRow } from "../api";
import { credits, creditsHint, creditValue, duration, money, tokens } from "../format";
import { SearchIcon, EditorIcon } from "../components/Icons";
import { ProviderTag, providerName } from "../components/Agents";
import { EditPanel, FilesPanel, Highlight, HandoffPanel, ReadPanel } from "../components/SessionPanels";
import { AgentIcon } from "../components/Agents";
import { SearchSelect } from "../components/SearchSelect";
import { useProjectOptions } from "../features/projectOptions";

const WHEN = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Panel = "read" | "edit" | "handoff" | "files";

function Row({ s, words, snippet, onMarks, onOpen }: { s: SessionRow; words: string[]; snippet?: string; onMarks: (m: Marks) => void; onOpen?: (id: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const vscode = s.entrypoint.includes("vscode");
  // Buttons wait for the reload: each change is built on the row's current marks.
  const [saving, setSaving] = useState(false);
  useEffect(() => setSaving(false), [s.marks]);
  const mark = (patch: Partial<Marks>) => {
    setSaving(true);
    setMarks(s.id, { ...s.marks, ...patch }).then(onMarks).catch((e) => { setSaving(false); setError(String(e)); });
  };
  const tab = (id: Panel, label: string) => (
    <button className={`ghost ${panel === id ? "seg-on" : ""}`} aria-expanded={panel === id} onClick={() => setPanel(panel === id ? null : id)}>{label}</button>
  );
  return (
    <li className="srow srow-open">
      <div className="srow-top">
        <div className="srow-main">
          <h3 className="srow-title"><ProviderTag provider={s.provider} /> {onOpen ? <button type="button" className="title-link" onClick={() => onOpen(s.id)} title="Open this session: history, summary and continue options"><Highlight text={s.title} words={words} /></button> : <Highlight text={s.title} words={words} />}</h3>
          {snippet ? (
            <p className="srow-prompt"><Highlight text={snippet} words={words} /></p>
          ) : s.last_prompt && s.last_prompt !== s.title && (
            <p className="srow-prompt" title={s.last_prompt}>
              <span className="muted">Last asked: </span><Highlight text={s.last_prompt} words={words} />
            </p>
          )}
          <p className="srow-meta">
            <span><Highlight text={s.project} words={words} /></span>
            <span>{WHEN.format(new Date(s.last_active))}</span>
            <span>{duration(s.active_secs * 1000)} active</span>
            {s.model && <span>{s.model.replace(/^claude-/, "")}</span>}
            <span>{s.requests} requests · {tokens(s.tokens)} tokens</span>
            {s.saved && <span>saved copy</span>}
            {s.marks.archived && <span>archived</span>}
          </p>
          {s.marks.tags.length > 0 && <p className="srow-meta">{s.marks.tags.map((t) => <span key={t} className="tag">{t}</span>)}</p>}
          {s.marks.note && <p className="srow-prompt" title={s.marks.note}><span className="muted">Note: </span>{s.marks.note}</p>}
          {error && <p className="reply-error" role="alert">{error}</p>}
        </div>
        <div className="srow-side">
          <span className="srow-cost" title={s.provider === "copilot" ? creditsHint(s.ai_credits) : undefined}>{s.provider === "copilot" ? credits(s.ai_credits) : money(s.cost)}</span>
          {s.provider === "copilot" && s.ai_credits && <span className="srow-credit-value" title={creditsHint(s.ai_credits)}>{creditValue(s.ai_credits)} credit value{s.ai_credits.partial ? " · partial" : ""}</span>}
          {!s.saved && (
            <button
              className="ghost"
              onClick={() => (s.provider === "claude" ? openSession(s.id) : focusSession(s.id)).then(() => setError(null)).catch((e) => setError(String(e)))}
            >
              <EditorIcon name={s.entrypoint === "visual-studio" ? "Visual Studio" : vscode || s.provider !== "claude" ? "VS Code" : "terminal"} />
              {s.entrypoint === "visual-studio" ? "Open in Visual Studio" : vscode || s.provider !== "claude" ? "Open in VS Code" : "Resume in terminal"}
            </button>
          )}
        </div>
      </div>
      <div className="srow-buttons">
        {onOpen && <button className="ghost" onClick={() => onOpen(s.id)}>History and continue</button>}
        <button className="ghost" disabled={saving} aria-pressed={s.marks.pinned} onClick={() => mark({ pinned: !s.marks.pinned })}>{s.marks.pinned ? "Unpin" : "Pin"}</button>
        <button className="ghost" disabled={saving} onClick={() => mark({ archived: !s.marks.archived })}>{s.marks.archived ? "Unarchive" : "Archive"}</button>
        {tab("edit", "Name, tags, notes")}
        {tab("read", "Read")}
        {tab("handoff", "Handoff")}
        {s.provider === "claude" && !s.saved && tab("files", "Files changed")}
      </div>
      {panel && (
        <div className="panel">
          {panel === "read" && <ReadPanel id={s.id} words={words} />}
          {panel === "edit" && <EditPanel s={s} onSaved={(m) => { onMarks(m); setPanel(null); }} />}
          {panel === "handoff" && <HandoffPanel id={s.id} from={{ agent: s.provider, model: s.model ?? "" }} />}
          {panel === "files" && <FilesPanel id={s.id} />}
        </div>
      )}
    </li>
  );
}

export function SessionsView({ initialProject = "", initialQuery = "", onOpen }: { initialProject?: string; initialQuery?: string; onOpen?: (id: string) => void }) {
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [project, setProject] = useState(initialProject);
  const [agent, setAgent] = useState("");
  const [tag, setTag] = useState("");
  const [archived, setArchived] = useState(false);
  const [sort, setSort] = useState<"recent" | "cost">("recent");
  // Matches inside conversations, for the query they were searched with.
  const [deep, setDeep] = useState<{ query: string; hits: Map<string, string> } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const load = () => sessionHistory().then(setRows).catch((e) => setError(String(e)));
  useEffect(() => { load(); }, []);

  const projects = useMemo(() => {
    const count = new Map<string, number>();
    rows?.forEach((r) => count.set(r.project, (count.get(r.project) ?? 0) + 1));
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }, [rows]);
  const projectOptions = useProjectOptions(projects);
  const agents = useMemo(() => [...new Set((rows ?? []).map((r) => r.provider))], [rows]);
  const tags = useMemo(() => [...new Set((rows ?? []).flatMap((r) => r.marks.tags))].sort(), [rows]);

  // Removing the last use of the picked tag must not leave an invisible filter behind.
  useEffect(() => { if (tag && rows && !tags.includes(tag)) setTag(""); }, [tag, tags, rows]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = deep?.query === query ? deep.hits : null;
  const shown = (rows ?? [])
    .filter((r) => {
      if (project && r.project !== project) return false;
      if (agent && r.provider !== agent) return false;
      if (tag && !r.marks.tags.includes(tag)) return false;
      if (r.marks.archived && !archived) return false;
      const hay = `${r.title} ${r.project} ${r.last_prompt} ${r.marks.tags.join(" ")} ${r.marks.note}`.toLowerCase();
      return words.every((w) => hay.includes(w)) || !!hits?.has(r.id); // every word must match somewhere
    })
    // Pinned first; the rows already arrive newest first.
    .sort((a, b) => Number(b.marks.pinned) - Number(a.marks.pinned) || (sort === "cost" ? b.cost - a.cost : 0));

  const searchInside = () => {
    if (!words.length || searching) return;
    setSearching(true);
    setSearchError("");
    searchConversations(query)
      .then((found) => setDeep({ query, hits: new Map(found.map((h) => [h.id, h.snippet])) }))
      .catch((e) => setSearchError(String(e)))
      .finally(() => setSearching(false));
  };

  if (error) return <p className="callout callout-error" role="alert">Couldn't load sessions: {error}</p>;
  if (!rows) return <div className="loading"><span className="loading-bar" /></div>;

  return (
    <>
      <div className="session-filters">
        <label className="search">
          <SearchIcon />
          <input
            type="search"
            placeholder="Search… Enter looks inside chats"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && searchInside()}
            aria-label="Search sessions"
          />
        </label>
        <button className="ghost" disabled={!words.length || searching} onClick={searchInside}>{searching ? "Searching…" : "Search inside"}</button>
        <SearchSelect label="Project" value={project} onChange={setProject} options={[{ value: "", label: "All projects" }, ...projectOptions]} />
        {agents.length > 1 && (
          <SearchSelect label="Agent" value={agent} onChange={setAgent} options={[{ value: "", label: "All agents" }, ...agents.map((a) => ({ value: a, label: providerName(a), icon: <AgentIcon provider={a} /> }))]} />
        )}
        {tags.length > 0 && (
          <SearchSelect label="Tag" value={tag} onChange={setTag} options={[{ value: "", label: "All tags" }, ...tags.map((t) => ({ value: t, label: t }))]} />
        )}
        <div className="filters" role="group" aria-label="Sort">
          <button className={`seg ${sort === "recent" ? "seg-on" : ""}`} aria-pressed={sort === "recent"} onClick={() => setSort("recent")}>Recent</button>
          <button className={`seg ${sort === "cost" ? "seg-on" : ""}`} aria-pressed={sort === "cost"} onClick={() => setSort("cost")}>Most expensive</button>
        </div>
        <label className="check-line muted"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
      </div>

      {searchError && <p className="reply-error" role="alert">Search failed: {searchError}</p>}

      <p className="muted" role="status">
        {shown.length} of {rows.length} sessions · {money(shown.reduce((s, r) => s + r.cost, 0))} · last 30 days and saved copies
        {hits && ` · ${hits.size} matched inside conversations`}
      </p>
      {shown.some((s) => s.provider === "copilot") && <p className="footnote">Copilot credit value is a USD equivalent, not necessarily an extra charge. 1 credit = $0.01; it is not included in the cost total above.</p>}

      {shown.length === 0 ? (
        <div className="empty">
          <h3>No sessions match</h3>
          <p className="muted">Try fewer words, "Search inside", or a different project.</p>
        </div>
      ) : (
        <ul className="srows">
          {shown.map((s) => (
            <Row
              key={s.id}
              s={s}
              words={words}
              snippet={hits?.get(s.id)}
              // Reload after a change: a cleared name must fall back to the agent's title.
              onMarks={() => load()}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </>
  );
}
