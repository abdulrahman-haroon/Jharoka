import { useCallback, useEffect, useState } from "react";
import {
  getSettings, saveSettings, timeline, timelinePatch, timelineRestore, timelineSince,
  type Provider, type TimelineFilter, type TimelinePage, type TurnRow,
} from "../api";
import { AgentIcon, providerName } from "../components/Agents";
import { Diff } from "../components/Diff";
import { ClockIcon } from "../components/Icons";
import { SearchSelect } from "../components/SearchSelect";
import { byDay, changeTotals, proof } from "../features/timeline";
import { money, tokens } from "../format";

const PAGE = 50;
const REFRESH_MS = 10_000;
const AGENTS: Provider[] = ["claude", "codex", "copilot"];

type OpenChat = (project: string, session: string) => void;
type Props = { onOpenChat: OpenChat; onSearchChats: (query: string) => void };

export function TimelineView({ onOpenChat, onSearchChats }: Props) {
  const [filter, setFilter] = useState<TimelineFilter>({ query: "", project: "", provider: null, changed: false, limit: PAGE });
  const [page, setPage] = useState<TimelinePage | null>(null);
  const [open, setOpen] = useState("");
  const [undo, setUndo] = useState<boolean | null>(null);
  const [showChats, setShowChats] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    timeline(filter).then((p) => { setPage(p); setError(""); }).catch((e) => setError(String(e)));
  }, [filter]);
  useEffect(() => {
    const first = setTimeout(load, 150);
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);
  useEffect(() => { getSettings().then((s) => setUndo(s.undo_snapshots)).catch(() => {}); }, []);

  const saveUndo = (on: boolean) => {
    getSettings().then((s) => saveSettings({ ...s, undo_snapshots: on })).then((s) => setUndo(s.undo_snapshots)).catch((e) => setError(String(e)));
  };
  const set = (patch: Partial<TimelineFilter>) => setFilter((f) => ({ ...f, limit: PAGE, ...patch }));
  const jump = page?.jump;

  return (
    <div className="tl">
      {undo === false && (
        <section className="tl-banner">
          <div>
            <b>Turn on Undo</b>
            <span>Before each turn, Jharoka saves a hidden snapshot inside that git project. Your branch, commits and staged files are not touched, and files only change when you click Restore. Ignored files, keys, .env files and files over 10 MB are not saved.</span>
          </div>
          <button type="button" className="primary" onClick={() => saveUndo(true)}>Turn on</button>
        </section>
      )}
      <div className="tl-bar">
        <input className="text-input tl-search" type="search" value={filter.query} placeholder="Search what you asked, a chat name or a project" aria-label="Search turns" onChange={(e) => set({ query: e.target.value })} />
        <SearchSelect label="Project" value={filter.project} onChange={(project) => set({ project })} options={[{ value: "", label: "All projects" }, ...(page?.projects ?? []).map((p) => ({ value: p, label: p }))]} />
        <SearchSelect label="Agent" value={filter.provider ?? ""} onChange={(v) => set({ provider: (v || null) as Provider | null })} options={[{ value: "", label: "All agents" }, ...AGENTS.map((a) => ({ value: a, label: providerName(a), icon: <AgentIcon provider={a} size={13} /> }))]} />
        <button type="button" className="ghost tl-toggle" aria-pressed={filter.changed} onClick={() => set({ changed: !filter.changed })}>Changed files</button>
        {undo && <button type="button" className="ghost" title="Stop saving snapshots. Snapshots already saved stay." onClick={() => saveUndo(false)}>Undo is on</button>}
      </div>
      {filter.query.trim() && (
        <p className="tl-find">
          Lost a chat that your agent no longer lists? <button type="button" className="tl-link" onClick={() => onSearchChats(filter.query.trim())}>Search inside every message</button>
        </p>
      )}

      {jump && (
        <section className="tl-jump">
          <div>
            <b>{providerName(jump.provider)} turns use {jump.ratio.toFixed(1)}× more tokens since version {jump.version}</b>
            <span>Same model ({jump.model}). The middle turn went from {tokens(jump.previous_tokens)} on {jump.previous} ({jump.previous_turns} turns) to {tokens(jump.tokens)} ({jump.turns} turns). Longer chats also raise this.</span>
            {showChats && (
              <ul>
                {jump.chats.map((c) => (
                  <li key={c.session}><button type="button" className="tl-link" onClick={() => onOpenChat(c.project, c.session)}>{c.title}</button> · {c.project} · {tokens(c.tokens)} tokens</li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" className="ghost" aria-expanded={showChats} onClick={() => setShowChats((v) => !v)}>{showChats ? "Hide chats" : "See which chats"}</button>
        </section>
      )}

      {error && <p className="reply-error" role="alert">{error}</p>}
      {page && page.rows.length === 0 && <p className="muted tl-empty">{filter.query || filter.project || filter.provider || filter.changed ? "No turns match these filters." : "Nothing here yet. Use Claude Code, Codex or Copilot as you normally do, and each turn shows up here."}</p>}
      {byDay(page?.rows ?? []).map((group) => (
        <section key={group.day} aria-label={group.day}>
          <h2 className="tl-day">{group.day}</h2>
          {group.rows.map((row) => (
            <Turn key={row.id} row={row} open={open === row.id} onToggle={() => setOpen(open === row.id ? "" : row.id)} onOpenChat={onOpenChat} onDone={load} />
          ))}
        </section>
      ))}
      {page && page.total > page.rows.length && (
        <button type="button" className="ghost tl-more" onClick={() => setFilter((f) => ({ ...f, limit: f.limit + PAGE }))}>Show more ({page.total - page.rows.length} older)</button>
      )}
    </div>
  );
}

function Turn({ row, open, onToggle, onOpenChat, onDone }: { row: TurnRow; open: boolean; onToggle: () => void; onOpenChat: OpenChat; onDone: () => void }) {
  const totals = changeTotals(row.files);
  const state = proof(row);
  const what = row.restore ? "You restored files" : row.prompt || "A turn without a saved message";
  const spent = [row.tokens ? `${tokens(row.tokens)} tokens` : "", row.cost != null ? money(row.cost) : "", row.credits != null ? `${row.credits.toFixed(1)} credits` : ""].filter(Boolean).join(" · ");
  return (
    <article className={`tl-turn ${open ? "tl-open" : ""}`}>
      <div className="tl-row">
        <time className="tl-time">{new Date(row.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</time>
        {row.restore
          ? <span className="tl-agent" role="img" aria-label="Restore" title="Restore"><ClockIcon size={15} /></span>
          : <span className="tl-agent" role="img" aria-label={providerName(row.provider)} title={providerName(row.provider)}><AgentIcon provider={row.provider} size={15} /></span>}
        <span className="tl-what">
          <b title={what}>{what}</b>
          <small>{[row.project, row.title, row.model].filter(Boolean).join(" · ")}</small>
        </span>
        <span className="tl-change">
          {row.files.length ? <>{row.files.length} file{row.files.length > 1 ? "s" : ""} <i className="tl-add">+{totals.add}</i> <i className="tl-del">−{totals.del}</i></> : <em>{row.snapshot ? "no file changes" : ""}</em>}
          <small>{spent}</small>
        </span>
        <span className={`tl-proof tl-${state.tone}`}>{row.restore ? "" : <><i aria-hidden="true" />{state.text}</>}</span>
        <span className="tl-actions">
          {row.files.length > 0
            ? <button type="button" className="ghost" aria-expanded={open} onClick={onToggle}>{open ? "Hide" : "Undo"}</button>
            : row.session && <button type="button" className="ghost" onClick={() => onOpenChat(row.project, row.session)}>Chat</button>}
        </span>
      </div>
      {open && row.snapshot != null && <Restore row={row} at={row.snapshot} onOpenChat={onOpenChat} onDone={onDone} />}
    </article>
  );
}

function Restore({ row, at, onOpenChat, onDone }: { row: TurnRow; at: number; onOpenChat: OpenChat; onDone: () => void }) {
  const [later, setLater] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [diff, setDiff] = useState<{ path: string; patch: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { timelineSince(at).then(setLater).catch((e) => setError(String(e))); }, [at, message]);

  const run = (paths: string[]) => {
    setBusy(true);
    setError("");
    timelineRestore(at, paths)
      .then((n) => { setMessage(`Restored ${n} file${n > 1 ? "s" : ""}. To take that back, undo the "You restored files" entry at the top.`); onDone(); })
      .catch((e) => setError(String(e)))
      .finally(() => { setBusy(false); setConfirm(null); });
  };
  const show = (path: string) => {
    if (diff?.path === path) return setDiff(null);
    timelinePatch(at, path).then((patch) => setDiff({ path, patch })).catch((e) => setError(String(e)));
  };

  return (
    <div className="tl-detail">
      {row.files.map((f) => (
        <div key={f.path}>
          <div className="tl-file">
            <button type="button" className="tl-path" aria-expanded={diff?.path === f.path} title="Show what changed" onClick={() => show(f.path)}>{f.path}</button>
            {later.includes(f.path) && <span className="tl-later">changed again since</span>}
            {f.status !== "D" && <i className="tl-add">{f.status === "A" ? `new +${f.add}` : `+${f.add}`}</i>}
            {f.status !== "A" && <i className="tl-del">{f.status === "D" ? "deleted" : `−${f.del}`}</i>}
            <button type="button" className="ghost" disabled={busy} onClick={() => setConfirm([f.path])}>Restore</button>
          </div>
          {diff?.path === f.path && <Diff patch={diff.patch} />}
        </div>
      ))}
      <p className="tl-note">
        Restore puts files back to how they were before this turn. The current version is saved first.
        {later.length > 0 && " Some files were changed again since, and those later edits would be replaced."}
        {row.overlap && " Another chat was working in this folder at the same time, so some of these changes may be its own."}
      </p>
      {confirm ? (
        <div className="tl-acts" role="alertdialog" aria-label="Confirm restore">
          <span>{confirm.length ? `Restore ${confirm[0]}?` : `Restore all ${row.files.length} files?`}</span>
          <button type="button" className="primary" disabled={busy} onClick={() => run(confirm)}>Yes, restore</button>
          <button type="button" className="ghost" onClick={() => setConfirm(null)}>Cancel</button>
        </div>
      ) : (
        <div className="tl-acts">
          <button type="button" className="primary" disabled={busy} onClick={() => setConfirm([])}>Restore all {row.files.length}</button>
          {row.session && <button type="button" className="ghost" onClick={() => onOpenChat(row.project, row.session)}>Open chat</button>}
        </div>
      )}
      {message && <p className="tl-note" role="status">{message}</p>}
      {error && <p className="reply-error" role="alert">{error}</p>}
    </div>
  );
}
