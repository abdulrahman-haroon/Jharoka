import { useCallback, useEffect, useMemo, useState } from "react";
import { getSettings, githubAccounts, githubConnect, githubProgress, githubStats, saveSettings, type GithubProgress, type GithubStats } from "../api";
import { classify, filterReposByAccount, within, type Classified } from "../githubStats";
import { useSessionRows } from "../useSessionRows";
import { repoOptions, SearchSelect } from "../components/SearchSelect";
import { AlertIcon, CheckIcon, PrIcon, SpinIcon } from "../components/Icons";
import { since } from "../format";
import { Accounts } from "./github/Accounts";
import { Issues } from "./github/Issues";
import { Overview } from "./github/Overview";
import { PrDetail } from "./github/PrDetail";
import { PullRequests } from "./github/PullRequests";
import { Repositories } from "./github/Repositories";

const RANGES = [30, 90, 180] as const;
type Tab = "overview" | "prs" | "issues" | "repos" | "accounts";
const TABS: [Tab, string][] = [["overview", "Overview"], ["prs", "Pull requests"], ["issues", "Issues"], ["repos", "Repositories"], ["accounts", "Accounts"]];

function Loader({ elapsed }: { elapsed: number }) {
  const [p, setP] = useState<GithubProgress | null>(null);
  useEffect(() => {
    const t = setInterval(() => githubProgress().then(setP).catch(() => {}), 500);
    return () => clearInterval(t);
  }, []);
  const known = p && p.total > 0;
  return (
    <div className="gh-loader" role="status" aria-live="polite">
      <span className="gh-loader-spin"><SpinIcon size={22} /></span>
      <div className="gh-loader-text">
        <strong>{p?.phase || "Starting"}…</strong>
        <span className="muted">{known ? `${p.done} of ${p.total} repositories read` : "Getting ready"} · {elapsed}s</span>
        <span className={`gh-loader-bar ${known && p.done > 0 ? "" : "gh-loader-bar-wait"}`}><span style={known && p.done > 0 ? { width: `${(p.done / p.total) * 100}%` } : undefined} /></span>
      </div>
    </div>
  );
}

function Consent({ onEnable, busy }: { onEnable: () => void; busy: boolean }) {
  return (
    <section className="card gh-intro">
      <span className="gh-intro-icon"><PrIcon size={26} /></span>
      <h2 className="card-title">See what your agents ship to GitHub</h2>
      <p className="muted">Pull requests and issues for the repositories behind your projects, and how many of those pull requests your agents made, how often they get merged, and how long that takes.</p>
      <ul className="gh-facts">
        <li><CheckIcon /><span>Read-only. It uses the GitHub CLI's sign-ins to read repository, pull request and issue details, including PR descriptions and commit messages for attribution.</span></li>
        <li><CheckIcon /><span>On request, a pull request preview fetches up to 30 file snippets. Code is shown only in the main window and is not saved by Jharoka.</span></li>
        <li><CheckIcon /><span>Only repositories found in your projects' <code>.git/config</code>, the last 180 days, refreshed at most every 10 minutes.</span></li>
        <li><CheckIcon /><span>If you clone through several SSH profiles (<code>git@personal:</code>, <code>git@work:</code>), Jharoka asks SSH which GitHub user each one is and reads it with that user's CLI sign-in. A token is only held in memory for the request, never saved.</span></li>
        <li><CheckIcon /><span>GitHub activity is refreshed periodically while enabled. Turn it off in Settings at any time.</span></li>
      </ul>
      <div className="composer-buttons"><button type="button" className="primary" disabled={busy} onClick={onEnable}>Turn on GitHub stats</button></div>
    </section>
  );
}

export function GithubView() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [allAccounts, setAllAccounts] = useState(false);
  const [stats, setStats] = useState<GithubStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<(typeof RANGES)[number]>(90);
  const [repo, setRepo] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [selected, setSelected] = useState<{ pr: Classified; from: Tab } | null>(null);
  const [connectedFor, setConnectedFor] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const { rows } = useSessionRows();

  useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [loading]);

  const load = useCallback((refresh: boolean) => {
    setLoading(true);
    setError(null);
    githubStats(refresh).then(setStats).catch((e) => setError(String(e))).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    getSettings().then((s) => { setEnabled(s.github.enabled); setAllAccounts(s.github.all_accounts); }).catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    if (enabled) load(false);
  }, [enabled, load]);

  const save = async (github: { enabled: boolean; all_accounts: boolean }) => {
    setLoading(true);
    try {
      await saveSettings({ ...(await getSettings()), github });
      setEnabled(github.enabled);
      setAllAccounts(github.all_accounts);
      if (github.enabled) load(true);
      else setLoading(false);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  };
  const connect = (login: string | null) => {
    setConnectedFor(login ?? "the account you want");
    setWaitingSince(Date.now());
    githubConnect().catch((e) => {
      setError(String(e));
      setWaitingSince(null);
    });
  };

  useEffect(() => {
    if (waitingSince === null) return;
    const before = stats?.signed_in.length ?? 0;
    const t = setInterval(() => {
      githubAccounts().then((a) => {
        if (a.length > before) {
          setWaitingSince(null);
          load(true);
        }
      }).catch(() => {});
    }, 3000);
    const giveUp = setTimeout(() => setWaitingSince(null), 10 * 60_000);
    return () => {
      clearInterval(t);
      clearTimeout(giveUp);
    };
  }, [waitingSince, stats, load]);

  const now = Date.now();
  const scoped = useMemo(() => filterReposByAccount(stats?.repos ?? [], stats?.active ?? null, account), [stats, account]);
  const repos = useMemo(() => scoped.filter((r) => repo === null || r.repo === repo), [scoped, repo]);
  const all = useMemo(() => classify(repos.filter((r) => !r.error), rows ?? []), [repos, rows]);
  const prs = within(all, range, now);
  const failed = (stats?.repos ?? []).filter((r) => r.error);
  const incomplete = repos.filter((r) => r.attribution_incomplete);
  const toConnect = [...new Set(failed.filter((f) => f.connect && f.login).map((f) => f.login as string))];

  if (enabled === null && !error) return <div className="loading"><span className="loading-bar" /></div>;
  if (enabled === false) return <>{error && <p className="callout callout-error" role="alert">{error}</p>}<Consent busy={loading} onEnable={() => save({ enabled: true, all_accounts: true })} /></>;

  const view = { repos: repos.filter((r) => !r.error), all, prs, range, now };

  return (
    <div className="gh">
      <div className="gh-toolbar">
        <div className="projects-bar">
          <SearchSelect label="Repository" value={repo ?? ""} onChange={(v) => setRepo(v || null)} options={[{ value: "", label: "All repositories" }, ...repoOptions(scoped.filter((r) => !r.error).map((r) => r.repo))]} />
          {(stats?.signed_in.length ?? 0) > 0 && <SearchSelect label="Account" value={account ?? ""} onChange={(a) => { setAccount(a || null); setRepo(null); }} options={[{ value: "", label: "All accounts" }, ...stats!.signed_in.map((a) => ({ value: a, label: a }))]} />}
          <div className="filters" role="group" aria-label="Time range">
            {RANGES.map((r) => <button key={r} className={`seg ${range === r ? "seg-on" : ""}`} aria-pressed={range === r} onClick={() => setRange(r)}>{r} days</button>)}
          </div>
          <div className="gh-toolbar-actions">
            <span className="muted gh-updated">{stats ? `Updated ${since(stats.fetched_at)} ago` : ""}</span>
            <button type="button" className="ghost" disabled={loading} onClick={() => load(true)}>{loading ? <><SpinIcon size={13} /> Refreshing</> : "Refresh"}</button>
          </div>
        </div>
        {stats && <p className="footnote">Account filters use the sign-in that read each repository, not the pull request author.</p>}
      </div>

      {error && (
        <div className="attention-item" role="alert">
          <AlertIcon size={16} />
          <span className="attention-text">{error}</span>
          <button type="button" className="ghost" onClick={() => load(true)}>Try again</button>
        </div>
      )}
      {incomplete.length > 0 && (
        <div className="attention-item" role="status">
          <AlertIcon size={16} />
          <span className="attention-text">Commit attribution couldn't be read for {incomplete.map((r) => r.repo).join(", ")}. Agent involvement counts may be understated; refresh to try again.</span>
        </div>
      )}

      {stats && (failed.length > 0 || !allAccounts) && (
        <section className="attention" aria-label="Needs setup">
          {!allAccounts && (
            <div className="attention-item">
              <AlertIcon size={16} />
              <span className="attention-text"><strong>Only your default GitHub account is being read.</strong> Repositories cloned through other SSH profiles may be inaccessible.</span>
              <button type="button" className="primary" disabled={loading} onClick={() => save({ enabled: true, all_accounts: true })}>Use all my accounts</button>
            </div>
          )}
          {toConnect.map((login) => (
            <div key={login} className="attention-item">
              <AlertIcon size={16} />
              <span className="attention-text"><strong>{login}</strong> isn't signed in to the GitHub CLI, so {failed.filter((f) => f.login === login).length} {failed.filter((f) => f.login === login).length === 1 ? "repository is" : "repositories are"} unreadable ({[...new Set(failed.filter((f) => f.login === login).map((f) => f.profile).filter(Boolean))].join(", ")}).</span>
              <button type="button" className="primary" onClick={() => { connect(login); setTab("accounts"); }}>Connect {login}</button>
            </div>
          ))}
          {failed.filter((f) => !f.connect).length > 0 && allAccounts && (
            <div className="attention-item">
              <AlertIcon size={16} />
              <span className="attention-text"><strong>{failed.filter((f) => !f.connect).length} repositories couldn't be read.</strong> See why under Repositories.</span>
              <button type="button" className="ghost" onClick={() => setTab("repos")}>See why</button>
            </div>
          )}
        </section>
      )}

      <div className="tabs" role="tablist" aria-label="GitHub sections">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`tab ${tab === id ? "tab-on" : ""}`} onClick={() => { setSelected(null); setTab(id); }}>
            {label}{id === "accounts" && (failed.length > 0 || !allAccounts) && <span className="settings-flag" title="Needs attention" />}
          </button>
        ))}
      </div>

      {loading && !stats && <Loader elapsed={elapsed} />}
      {stats && stats.repos.length === 0 && (
        <div className="empty">
          <h3>No GitHub repositories found</h3>
          <p className="muted">
            Looked at {stats.checked} project folder{stats.checked === 1 ? "" : "s"}. A project counts when its git remote <code>origin</code> points at GitHub (github.com, or an SSH alias for it).
            {stats.unmatched.length > 0 && <> No usable remote in: {stats.unmatched.join(", ")}.</>}
          </p>
        </div>
      )}
      {stats && stats.repos.length > 0 && (
        <>
          {selected && <PrDetail pr={selected.pr} profile={stats.repos.find((r) => r.repo === selected.pr.repo)?.profile} account={stats.repos.find((r) => r.repo === selected.pr.repo)?.account} onBack={() => setSelected(null)} backLabel={selected.from === "overview" ? "Overview" : "Pull requests"} />}
          {!selected && tab === "overview" && <Overview v={view} onOpen={(pr) => setSelected({ pr, from: "overview" })} />}
          {!selected && tab === "prs" && <PullRequests v={view} onOpen={(pr) => setSelected({ pr, from: "prs" })} />}
          {!selected && tab === "issues" && <Issues v={view} />}
          {!selected && tab === "repos" && <Repositories v={view} all={repos} onOpen={(r) => { setRepo(r); setTab("overview"); }} />}
          {!selected && tab === "accounts" && <Accounts stats={stats} allAccounts={allAccounts} loading={loading} connectedFor={connectedFor} waiting={waitingSince !== null} onAllAccounts={(on) => save({ enabled: true, all_accounts: on })} onConnect={connect} />}
        </>
      )}
    </div>
  );
}
