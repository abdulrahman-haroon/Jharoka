import { useCallback, useEffect, useState } from "react";
import { codeGit, gitBranch, gitCommit, gitPr, gitSync, openGithub, type CodeGit } from "../api";
import { SearchSelect } from "./SearchSelect";
import { BranchPicker } from "./BranchPicker";
import { FetchIcon, PrIcon, PullIcon, PushIcon } from "./Icons";

type Draft = { base: string; title: string; body: string };

export function GitBar({ project, stamp, onDone }: { project: string; stamp: unknown; onDone: () => void }) {
  const [git, setGit] = useState<CodeGit | null>(null);
  const [message, setMessage] = useState("");
  const [fetching, setFetching] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState({ text: "", failed: false });
  const read = useCallback(() => { codeGit(project).then(setGit).catch(() => setGit(null)); }, [project]);
  useEffect(read, [read, stamp]);
  useEffect(() => { setDraft(null); setUrl(""); }, [git?.branch]);
  if (!git?.repo) return null;

  const act = (label: string, run: () => Promise<string>, after?: () => void) => {
    if (busy) return;
    setBusy(label);
    setResult({ text: "", failed: false });
    run()
      .then((text) => { setResult({ text, failed: false }); after?.(); })
      .catch((e) => setResult({ text: String(e), failed: true }))
      .finally(() => { setBusy(""); read(); onDone(); });
  };
  const dirty = git.changes.length;
  const unpublished = !git.upstream && git.remote && !!git.branch;
  const canPush = !!git.branch && (git.ahead > 0 || unpublished);
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const commit = () => { if (message.trim()) act("commit", () => gitCommit(project, message), () => setMessage("")); };
  const sync = (action: "fetch" | "pull" | "push") => act(action, () => gitSync(project, action));
  const latest = () => {
    if (!git.remote || fetching) return;
    setFetching(true);
    gitSync(project, "fetch").catch((e) => setResult({ text: String(e), failed: true })).finally(() => { setFetching(false); read(); });
  };
  const bases = git.branches.filter((b) => b !== git.branch);
  const startPr = () => setDraft({ base: git.base, title: git.commits.length === 1 ? git.commits[0] : git.branch.replace(/^.*\//, "").replace(/[-_]+/g, " "), body: git.commits.length > 1 ? git.commits.map((c) => `- ${c}`).reverse().join("\n") : "" });
  const sendPr = () => draft && act("pr", () => gitPr(project, draft.base, draft.title, draft.body).then((r) => { setUrl(r.url); return `Pull request is open (${r.account}).`; }), () => setDraft(null));
  const view = (address: string) => { openGithub(address).catch((e) => setResult({ text: String(e), failed: true })); };

  const state = [
    !git.remote ? "No remote" : unpublished ? "Branch not pushed yet" : git.ahead ? `${git.ahead} to push` : "",
    git.behind ? `${git.behind} to pull` : "",
    dirty ? "" : "All committed",
  ].filter(Boolean).join(" · ");
  const working: Record<string, string> = { commit: "Committing…", pull: "Pulling…", push: "Pushing…", fetch: "Fetching…", branch: "Switching…", pr: "Creating…" };
  const main = dirty
    ? { label: `Commit ${count(dirty, "file")}`, off: !message.trim(), run: commit }
    : canPush
      ? { label: unpublished ? "Publish branch" : `Push ${count(git.ahead, "commit")}`, off: false, run: () => sync("push") }
      : git.behind
        ? { label: `Pull ${count(git.behind, "commit")}`, off: false, run: () => sync("pull") }
        : null;

  return (
    <div className="git-bar sh-s">
      <div className="git-head">
        <BranchPicker current={git.branch} branches={git.branches} local={git.local} fetching={fetching} disabled={!!busy} onOpen={latest} onSwitch={(b) => act("branch", () => gitBranch(project, b, false))} onCreate={(b) => act("branch", () => gitBranch(project, b, true))} />
        {git.remote && (
          <>
            <button type="button" className="sh-icon-btn" title="Fetch: check the remote for new commits" aria-label="Fetch" disabled={!!busy} onClick={() => sync("fetch")}><FetchIcon size={15} /></button>
            <button type="button" className="sh-icon-btn" title={git.behind ? `Pull ${count(git.behind, "commit")}` : "Pull"} aria-label="Pull" disabled={!!busy || !git.upstream} onClick={() => sync("pull")}><PullIcon /></button>
            <button type="button" className="sh-icon-btn" title={unpublished ? "Publish branch" : git.ahead ? `Push ${count(git.ahead, "commit")}` : "Nothing to push"} aria-label="Push" disabled={!!busy || !canPush} onClick={() => sync("push")}><PushIcon /></button>
          </>
        )}
      </div>
      {state && <p className={`git-state ${canPush || git.behind ? "git-warn" : ""}`}>{state}</p>}
      {git.fork && <p className="git-state">{count(git.commits.length, "commit")} and {count(git.branch_changes.length, "file")} compared with {git.base}</p>}
      {dirty > 0 && <textarea className="sh-input git-message" value={message} placeholder="Commit message" title="Ctrl+Enter commits" aria-label="Commit message" onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); } }} />}
      {main && <button type="button" className="sh-btn sh-pri git-wide" disabled={main.off || !!busy} onClick={main.run}>{working[busy] ?? main.label}</button>}
      {git.github && git.fork && git.commits.length > 0 && !draft && !url && <button type="button" className="sh-btn git-wide" onClick={startPr}><PrIcon size={13} />Create pull request…</button>}
      {draft && (
        <div className="git-pr">
          <span className="sh-t3">{git.github}: {git.branch} into</span>
          <SearchSelect label="Base branch" className="sh-input" value={draft.base} onChange={(base) => setDraft({ ...draft, base })} options={bases.map((b) => ({ value: b, label: b }))} />
          <input className="sh-input" value={draft.title} placeholder="Title" aria-label="Pull request title" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea className="sh-input git-message" value={draft.body} placeholder="Description (optional)" aria-label="Pull request description" onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          {dirty > 0 && <span className="git-warn">Uncommitted changes are not part of it.</span>}
          <button type="button" className="sh-btn sh-pri git-wide" disabled={!draft.title.trim() || !!busy} onClick={sendPr}>{busy === "pr" ? "Creating…" : canPush ? "Push and create" : "Create"}</button>
          <div className="git-row">
            <button type="button" className="sh-link" onClick={() => setDraft(null)}>Cancel</button>
            <span className="sh-grow" />
            <button type="button" className="sh-link" title="Finish it in the browser" onClick={() => view(`https://github.com/${git.github}/compare/${draft.base}...${git.branch}`)}>Open on github.com</button>
          </div>
        </div>
      )}
      {busy && !main && busy !== "pr" && <p className="git-state" role="status">{working[busy]}</p>}
      {result.text && <p className={result.failed ? "sh-error git-result" : "sh-t3 git-result"} role={result.failed ? "alert" : "status"}>{result.text}</p>}
      {url && <button type="button" className="sh-btn git-wide" onClick={() => view(url)}>View pull request</button>}
      {git.author && dirty > 0 && <span className="sh-t3 git-author" title={git.author}>Commits as {git.author}</span>}
    </div>
  );
}
