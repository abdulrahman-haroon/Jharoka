import { useEffect, useState } from "react";
import { getSettings, githubStats, type GithubStats } from "../api";
import { activityByRepo, filterReposByAccount } from "../githubStats";
import { PrIcon } from "./Icons";
import { repoOptions, SearchSelect } from "./SearchSelect";

type State = { kind: "loading" } | { kind: "off" } | { kind: "error"; message: string } | { kind: "ready"; stats: GithubStats; allAccounts: boolean };

export function GithubSnapshot({ days, onOpen }: { days: number; onOpen: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [account, setAccount] = useState("");
  const [repo, setRepo] = useState("");
  useEffect(() => {
    let active = true;
    getSettings().then(async (settings) => {
      if (!settings.github.enabled) {
        if (active) setState({ kind: "off" });
        return;
      }
      const stats = await githubStats(false);
      if (active) setState({ kind: "ready", stats, allAccounts: settings.github.all_accounts });
    }).catch((e) => { if (active) setState({ kind: "error", message: String(e) }); });
    return () => { active = false; };
  }, []);

  const stats = state.kind === "ready" ? state.stats : null;
  const scope = filterReposByAccount(stats?.repos ?? [], stats?.active ?? null, account || null);
  const selected = scope.filter((r) => !repo || r.repo === repo);
  const readable = selected.filter((r) => !r.error);
  const now = Date.now();
  const counts = activityByRepo(selected, days, now);
  const prs = counts.reduce((sum, r) => sum + r.prs, 0);
  const issues = counts.reduce((sum, r) => sum + r.issues, 0);
  const ranked = counts.filter((r) => r.prs + r.issues > 0).sort((a, b) => (b.prs + b.issues) - (a.prs + a.issues) || a.repo.localeCompare(b.repo)).slice(0, 5);
  const max = Math.max(1, ...ranked.map((r) => r.prs + r.issues));
  const failed = selected.length - readable.length;

  return (
    <section className="card gh-snapshot">
      <div className="home-section-head">
        <div><h2><PrIcon size={15} /> GitHub activity</h2><p>Repositories detected from local projects · last {days} days</p></div>
        <button type="button" className="back-link" onClick={onOpen}>Open GitHub →</button>
      </div>
      {state.kind === "loading" && <p className="muted gh-snapshot-note" role="status">Loading GitHub activity…</p>}
      {state.kind === "off" && <p className="muted gh-snapshot-note">GitHub activity is off. Enable it on the GitHub page to see pull requests and issues here.</p>}
      {state.kind === "error" && <p className="callout callout-error" role="alert">Couldn't load GitHub activity: {state.message}</p>}
      {state.kind === "ready" && (
        <>
          <div className="gh-snapshot-filters">
            <label>Read as <SearchSelect label="GitHub activity account" value={account} onChange={(a) => { setAccount(a); setRepo(""); }} options={[{ value: "", label: "All available accounts" }, ...state.stats.signed_in.map((a) => ({ value: a, label: a }))]} /></label>
            <label>Repository <SearchSelect label="GitHub activity repository" value={repo} onChange={setRepo} options={[{ value: "", label: "All detected repositories" }, ...repoOptions(scope.map((r) => r.repo))]} /></label>
          </div>
          {!state.allAccounts && <p className="callout">Only the default GitHub account is enabled. Enable other signed-in accounts on the GitHub page to include them.</p>}
          {failed > 0 && <p className="callout">{failed} {failed === 1 ? "repository couldn't" : "repositories couldn't"} be read. See the GitHub page for details.</p>}
          {selected.length === 0 ? <p className="muted gh-snapshot-note">No detected repositories match this filter.</p> : readable.length > 0 && (
            <div className="gh-snapshot-content">
              <div className="gh-snapshot-stats">
                <div><strong>{prs}</strong><span>PRs opened</span></div>
                <div><strong>{issues}</strong><span>Issues opened</span></div>
                <div><strong>{readable.length}</strong><span>Repositories read</span></div>
              </div>
              {ranked.length === 0 ? <p className="muted">No PRs or issues opened in this period.</p> : (
                <div className="gh-snapshot-ranking">
                  <div className="gh-snapshot-ranking-head"><h3>Most active repositories</h3><span>PRs and issues opened</span></div>
                  <ul className="gh-snapshot-list" aria-label="Most active repositories">
                    {ranked.map((r) => <li key={r.repo}>
                      <span className="gh-snapshot-row"><strong title={r.repo}>{r.repo}</strong><span>{r.prs} PR{r.prs === 1 ? "" : "s"} · {r.issues} issue{r.issues === 1 ? "" : "s"}</span></span>
                      <span className="track"><span className="track-fill" style={{ width: `${((r.prs + r.issues) / max) * 100}%` }} /></span>
                    </li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
          <p className="footnote">GitHub counts are separate from local agent usage. Accounts identify the sign-in that read a repository, not the author. Results are limited to detected repositories and GitHub fetch caps.</p>
        </>
      )}
    </section>
  );
}
