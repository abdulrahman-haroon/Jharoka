import { useEffect, useMemo, useState } from "react";
import { sessionHistory, type Dashboard, type SessionRow } from "../api";
import { money, since, tokens } from "../format";
import { ProviderTag } from "../components/Agents";
import { SearchIcon } from "../components/Icons";
import { ProjectPage } from "./ProjectPage";

type Sort = "recent" | "cost" | "sessions";
const SORTS: [Sort, string][] = [["recent", "Recent"], ["cost", "Most spent"], ["sessions", "Most sessions"]];

export const hueOf = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export const Avatar = ({ name, size = 34 }: { name: string; size?: number }) => {
  const hash = [...name].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const cells = Array.from({ length: 15 }, (_, i) => {
    if (!(hash & (1 << i)) && i !== 7) return null;
    const x = i % 3, y = Math.floor(i / 3);
    return <g key={i}><rect x={x} y={y} width=".78" height=".78" rx=".15" />{x < 2 && <rect x={4 - x} y={y} width=".78" height=".78" rx=".15" />}</g>;
  });
  return (
    <span className="project-avatar" style={{ width: size, height: size, ["--hue" as string]: hueOf(name) }} aria-hidden="true">
      <svg viewBox="-.11 -.11 5 5" focusable="false">{cells}</svg>
    </span>
  );
};

export function ProjectsView({ onAdd, data, selected, onSelect, onOpenSession }: { onAdd: () => void; data: Dashboard | null; selected: string | null; onSelect: (project: string | null) => void; onOpenSession: (id: string) => void }) {
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  useEffect(() => { sessionHistory().then(setRows).catch((e) => setError(String(e))); }, []);

  const projects = useMemo(() => {
    const map = new Map<string, SessionRow[]>();
    for (const r of rows ?? []) map.set(r.project, [...(map.get(r.project) ?? []), r]);
    return [...map];
  }, [rows]);

  if (selected) return <ProjectPage project={selected} data={data} list={projects.find(([n]) => n === selected)?.[1] ?? []} onBack={() => onSelect(null)} onOpenSession={onOpenSession} />;
  if (error) return <p className="callout callout-error" role="alert">Couldn't load projects: {error}</p>;
  if (!rows) return <div className="loading"><span className="loading-bar" /></div>;
  if (projects.length === 0) return <div className="empty"><h3>No projects yet</h3><p className="muted">Add a folder, or use your agent in one and it appears by itself.</p><button type="button" className="sh-btn sh-pri" onClick={onAdd}>Add a project</button></div>;

  const cost = (l: SessionRow[]) => l.reduce((s, r) => s + r.cost, 0);
  const shown = projects
    .filter(([name]) => name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (sort === "cost" ? cost(b[1]) - cost(a[1]) : sort === "sessions" ? b[1].length - a[1].length : Date.parse(b[1][0].last_active) - Date.parse(a[1][0].last_active)));

  return (
    <>
      <div className="projects-bar">
        <label className="search">
          <SearchIcon size={15} />
          <input type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="filters" role="radiogroup" aria-label="Sort by">
          {SORTS.map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={sort === id} className={`seg ${sort === id ? "seg-on" : ""}`} onClick={() => setSort(id)}>{label}</button>
          ))}
        </div>
        <span className="muted">{shown.length} of {projects.length}</span>
      </div>
      {shown.length === 0 && <div className="empty"><h3>No project matches “{query}”</h3></div>}
      <ul className="projects">
        {shown.map(([name, list]) => {
          const live = data?.sessions.filter((s) => s.project === name && (s.state === "working" || s.state === "needs_you")) ?? [];
          const needs = live.some((s) => s.state === "needs_you");
          return (
            <li key={name}>
              <button className="project" onClick={() => onSelect(name)}>
                <span className="project-top">
                  <Avatar name={name} />
                  <span className="project-name">{name}</span>
                  {live.length > 0 && <span className={`badge ${needs ? "badge-needs_you" : "badge-working"}`}>{needs ? "Needs you" : `${live.length} working`}</span>}
                </span>
                <span className="project-latest" title={list[0].title}>{list[0].title}</span>
                <span className="project-stats">
                  <span><strong>{list.length}</strong><small>Sessions</small></span>
                  <span><strong>{money(cost(list))}</strong><small>Est. API cost</small></span>
                  <span><strong>{tokens(list.reduce((s, r) => s + r.tokens, 0))}</strong><small>Tokens</small></span>
                </span>
                <span className="project-foot">
                  <span className="project-line">{[...new Set(list.map((r) => r.provider))].map((p) => <ProviderTag key={p} provider={p} />)}</span>
                  <span className="muted">active {since(list[0].last_active)} ago</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
