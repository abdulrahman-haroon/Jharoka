use crate::actions::{git_in, git_write};
use crate::assistant::project_root;
use crate::{AppState, actions, browse, github};
use serde::Serialize;
use std::path::{Component, Path};
use tauri::{AppHandle, Manager};

const PAGE: usize = 100;
const MAX_CHANGES: usize = 1_000;
const MAX_BLOB_BYTES: u64 = browse::MAX_FILE_BYTES;

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Change {
    pub path: String,
    pub status: char,
}

#[derive(Serialize, Debug, Default)]
pub struct GitState {
    pub repo: bool,
    pub branch: String,
    pub changes: Vec<Change>,
    pub upstream: String,
    pub remote: bool,
    pub ahead: usize,
    pub behind: usize,
    pub author: String,
    pub github: String,
    pub branches: Vec<String>,
    pub local: Vec<String>,
    pub base: String,
    pub fork: String,
    pub branch_changes: Vec<Change>,
    pub commits: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Commit {
    pub hash: String,
    pub short: String,
    pub author: String,
    pub at: i64,
    pub subject: String,
    pub merge: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Blob {
    pub text: String,
    pub binary: bool,
}

fn visible(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\0', '\\'])
        && Path::new(path).components().all(|c| matches!(c, Component::Normal(n) if !browse::hidden(&n.to_string_lossy())))
}

fn valid_rev(rev: &str) -> bool {
    let hash = rev.strip_suffix('^').unwrap_or(rev);
    hash == "HEAD" || ((7..=64).contains(&hash.len()) && hash.chars().all(|c| c.is_ascii_hexdigit()))
}

fn name_status(out: &str) -> Vec<Change> {
    let mut fields = out.split('\0').filter(|f| !f.is_empty());
    let mut changes = Vec::new();
    while let (Some(status), Some(path)) = (fields.next(), fields.next()) {
        if visible(path) && changes.len() < MAX_CHANGES {
            changes.push(Change { path: path.to_string(), status: status.chars().next().unwrap_or('M') });
        }
    }
    changes
}

fn state(dir: &str) -> Result<GitState, String> {
    if git_in(dir, &["rev-parse", "--is-inside-work-tree"]).is_err() {
        return Ok(GitState::default());
    }
    let branch = git_in(dir, &["branch", "--show-current"])?.trim().to_string();
    let born = git_in(dir, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
    let mut changes = if born {
        name_status(&git_in(dir, &["diff", "--name-status", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", "HEAD", "--"])?)
    } else {
        Vec::new()
    };
    let list: &[&str] = if born { &["ls-files", "-z", "--others", "--exclude-standard"] } else { &["ls-files", "-z", "--cached", "--others", "--exclude-standard"] };
    let new = git_in(dir, list)?;
    changes.extend(new.split('\0').filter(|p| visible(p)).take(MAX_CHANGES.saturating_sub(changes.len())).map(|p| Change { path: p.to_string(), status: 'U' }));
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    let line = |args: &[&str]| git_in(dir, args).map(|o| o.trim().to_string()).unwrap_or_default();
    let upstream = line(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
    let remote = !line(&["remote"]).is_empty();
    let (behind, ahead) = if !upstream.is_empty() {
        let counts = line(&["rev-list", "--left-right", "--count", "@{u}...HEAD"]);
        let mut n = counts.split_whitespace().map(|n| n.parse().unwrap_or(0));
        (n.next().unwrap_or(0), n.next().unwrap_or(0))
    } else if born && remote {
        (0, line(&["rev-list", "--count", "HEAD", "--not", "--remotes"]).parse().unwrap_or(0))
    } else {
        (0, 0)
    };
    let email = line(&["config", "user.email"]);
    let author = if email.is_empty() { String::new() } else { format!("{} <{email}>", line(&["config", "user.name"])) };
    let github = github::find_repo(Path::new(dir)).map(|r| r.repo).unwrap_or_default();
    let (mut base, mut fork, mut branch_changes, mut commits) = (String::new(), String::new(), Vec::new(), Vec::new());
    if let Some(from) = base_ref(dir) {
        base = from.strip_prefix("origin/").unwrap_or(&from).to_string();
        if born && !branch.is_empty() && branch != base {
            fork = line(&["merge-base", &from, "HEAD"]);
            if !fork.is_empty() {
                branch_changes = name_status(&line(&["diff", "--name-status", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", &fork, "HEAD", "--"]));
                commits = line(&["log", "--no-show-signature", "--max-count=50", "--format=%s", &format!("{fork}..HEAD")]).lines().map(String::from).collect();
            }
        }
    }
    Ok(GitState { repo: true, branch, changes, upstream, remote, ahead, behind, author, github, branches: branches(dir), local: line(&["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"]).lines().map(String::from).collect(), base, fork, branch_changes, commits })
}

fn base_ref(dir: &str) -> Option<String> {
    let head = git_in(dir, &["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]).ok().map(|h| h.trim().to_string());
    head.filter(|h| !h.is_empty()).or_else(|| ["origin/main", "origin/master", "main", "master"].into_iter().find(|r| git_in(dir, &["rev-parse", "--verify", "-q", r]).is_ok()).map(String::from))
}

fn branches(dir: &str) -> Vec<String> {
    let refs = git_in(dir, &["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]).unwrap_or_default();
    let mut all: Vec<String> = Vec::new();
    for name in refs.lines().filter_map(|r| r.strip_prefix("refs/heads/").or_else(|| r.strip_prefix("refs/remotes/origin/"))) {
        if name != "HEAD" && all.len() < 200 && !all.iter().any(|b| b == name) {
            all.push(name.to_string());
        }
    }
    all
}

fn switch(dir: &str, name: &str, create: bool) -> Result<String, String> {
    if create {
        if name.starts_with('-') || name.len() > 120 || git_in(dir, &["check-ref-format", "--branch", name]).is_err() {
            return Err("That branch name can't be used.".into());
        }
        git_write(dir, &["switch", "-q", "-c", name])?;
        return Ok(format!("Created {name} and switched to it."));
    }
    if !branches(dir).iter().any(|b| b == name) {
        return Err("That branch doesn't exist.".into());
    }
    git_write(dir, &["switch", "-q", name])?;
    Ok(format!("Switched to {name}."))
}

fn pull(dir: &str) -> Result<String, String> {
    git_write(dir, &["pull", "--ff-only", "--quiet"]).map_err(|e| if e.contains("fast-forward") { "Your branch and the remote have both moved. Merge or rebase them in a terminal.".into() } else { e })?;
    Ok("Pulled.".into())
}

fn fetch(dir: &str) -> Result<String, String> {
    git_write(dir, &["fetch", "--quiet", "--prune"])?;
    Ok("Fetched.".into())
}

fn commit(dir: &str, message: &str) -> Result<String, String> {
    let message = message.trim();
    if message.is_empty() || message.chars().count() > 5_000 || message.contains('\0') {
        return Err("Write a commit message first.".into());
    }
    if !git_in(dir, &["rev-parse", "--show-prefix"])?.trim().is_empty() {
        return Err("This folder is inside a larger repository. Commit from the repository's top folder.".into());
    }
    if !git_in(dir, &["diff", "--name-only", "--diff-filter=U"])?.trim().is_empty() {
        return Err("There are merge conflicts. Resolve them first.".into());
    }
    git_write(dir, &["add", "-A"])?;
    let staged = git_in(dir, &["diff", "--cached", "--name-only", "-z", "--no-renames", "--diff-filter=d"])?;
    let held: Vec<String> = staged.split('\0').filter(|p| !p.is_empty() && !visible(p)).map(|p| format!(":(literal){p}")).collect();
    for chunk in held.chunks(50) {
        let mut args = vec!["reset", "-q", "--"];
        args.extend(chunk.iter().map(String::as_str));
        git_write(dir, &args)?;
    }
    let left_out = match held.len() {
        0 => String::new(),
        n => format!(" Left out {n} file(s) that may hold secrets."),
    };
    if git_in(dir, &["diff", "--cached", "--quiet"]).is_ok() {
        return Err(format!("Nothing to commit.{left_out}"));
    }
    git_write(dir, &["commit", "-q", "-m", message])?;
    Ok(format!("Committed.{left_out}"))
}

fn credential_hint(dir: &str) -> Vec<String> {
    let Some(repo) = github::find_repo(Path::new(dir)).filter(|r| r.alias.is_none()) else { return Vec::new() };
    let owner = repo.repo.split('/').next().unwrap_or_default();
    match actions::gh_accounts().iter().find(|a| a.0.eq_ignore_ascii_case(owner)) {
        Some((login, _)) => vec!["-c".into(), format!("credential.https://github.com.username={login}")],
        None => Vec::new(),
    }
}

fn push(dir: &str) -> Result<String, String> {
    let hint = credential_hint(dir);
    let send = |args: &[&str]| git_write(dir, &hint.iter().map(String::as_str).chain(args.iter().copied()).collect::<Vec<_>>());
    if git_in(dir, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok() {
        send(&["push", "--quiet"])?;
    } else {
        let branch = git_in(dir, &["branch", "--show-current"])?.trim().to_string();
        if branch.is_empty() {
            return Err("No branch is checked out.".into());
        }
        let remotes = git_in(dir, &["remote"])?;
        let remote = remotes.lines().find(|r| *r == "origin").or_else(|| remotes.lines().next()).ok_or("This repository has no remote to push to.")?;
        send(&["push", "--quiet", "-u", remote, &branch])?;
    }
    Ok("Pushed.".into())
}

#[derive(Serialize, Debug)]
pub struct PullRequest {
    pub url: String,
    pub account: String,
}

fn open_pr(dir: &str, base: &str, title: &str, body: &str, all_accounts: bool) -> Result<PullRequest, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 250 || body.chars().count() > 20_000 || title.contains('\0') || body.contains('\0') {
        return Err("Give the pull request a title.".into());
    }
    let remote = github::find_repo(Path::new(dir)).ok_or("This project has no GitHub remote.")?;
    let branch = git_in(dir, &["branch", "--show-current"])?.trim().to_string();
    if branch.is_empty() || branch == base || !branches(dir).iter().any(|b| b == base) {
        return Err("Switch to a branch of its own, and pick a different base.".into());
    }
    let accounts = actions::gh_accounts();
    let active = accounts.iter().find(|a| a.1).map(|a| a.0.clone()).ok_or("Sign in to the GitHub CLI first: run `gh auth login`.")?;
    let wanted = match &remote.alias {
        Some(alias) => actions::ssh_login(alias).ok_or_else(|| format!("Couldn't tell which GitHub user the SSH profile {alias} signs in as."))?,
        None => {
            let owner = remote.repo.split('/').next().unwrap_or_default();
            accounts.iter().find(|a| a.0.eq_ignore_ascii_case(owner)).map_or_else(|| active.clone(), |a| a.0.clone())
        }
    };
    let (account, is_active) = accounts.iter().find(|a| a.0.eq_ignore_ascii_case(&wanted)).cloned().ok_or_else(|| format!("This repository uses {wanted}, who isn't signed in to the GitHub CLI. Run `gh auth login` for that account."))?;
    let token = match is_active {
        true => None,
        false if all_accounts => Some(actions::gh_token(&account)?),
        false => return Err(format!("This repository uses {account}. Turn on \u{201c}use all my signed-in accounts\u{201d} in Settings to open it from here.")),
    };
    push(dir)?;
    let url = actions::gh_pr_create(&remote.repo, &branch, base, title, body, token.as_deref())?;
    Ok(PullRequest { url, account })
}

fn log(dir: &str, path: Option<&str>, branch: Option<&str>, skip: usize) -> Result<Vec<Commit>, String> {
    if path.is_some_and(|p| !visible(p)) {
        return Err("That file is hidden because it may hold secrets.".into());
    }
    let count = format!("--max-count={PAGE}");
    let skip = format!("--skip={skip}");
    let spec = format!(":(literal){}", path.unwrap_or("."));
    let mut args = vec!["log", "--no-show-signature", "--no-color", &count, &skip, "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%P%x1e"];
    let range = match branch {
        Some(name) => {
            if !branches(dir).iter().any(|b| b == name) {
                return Err("That branch doesn't exist.".into());
            }
            let local = format!("refs/heads/{name}");
            let full = if git_in(dir, &["rev-parse", "--verify", "-q", &local]).is_ok() { local } else { format!("refs/remotes/origin/{name}") };
            args.extend(["--right-only", "--cherry-pick", "--first-parent"]);
            Some(format!("HEAD...{full}"))
        }
        None => None,
    };
    args.extend(range.as_deref());
    args.extend(["--", &spec]);
    let out = git_in(dir, &args)?;
    Ok(out
        .split('\x1e')
        .filter_map(|record| {
            let mut f = record.trim_start().split('\x1f');
            Some(Commit { hash: f.next()?.to_string(), short: f.next()?.to_string(), author: f.next()?.to_string(), at: f.next()?.parse().ok()?, subject: f.next()?.to_string(), merge: f.next()?.contains(' ') })
        })
        .collect())
}

fn cherry_pick(dir: &str, hashes: &[String]) -> Result<String, String> {
    if hashes.is_empty() || hashes.len() > PAGE || !hashes.iter().all(|h| valid_rev(h) && h != "HEAD" && !h.ends_with('^')) {
        return Err("Pick the commits to copy first.".into());
    }
    if !git_in(dir, &["status", "--porcelain", "--untracked-files=no"])?.trim().is_empty() {
        return Err("Commit your changes first, then cherry-pick.".into());
    }
    let mut args = vec!["cherry-pick", "-m", "1"];
    args.extend(hashes.iter().map(String::as_str));
    if let Err(why) = git_write(dir, &args) {
        let clashes = git_in(dir, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
        let _ = git_write(dir, &["cherry-pick", "--abort"]);
        let clashes: Vec<&str> = clashes.lines().take(5).collect();
        return Err(match clashes.is_empty() {
            true => format!("Nothing was changed. {why}"),
            false => format!("Nothing was changed: {} would conflict. Cherry-pick it in your editor to resolve.", clashes.join(", ")),
        });
    }
    Ok(format!("Cherry-picked {} commit{}.", hashes.len(), if hashes.len() == 1 { "" } else { "s" }))
}

fn commit_files(dir: &str, hash: &str) -> Result<Vec<Change>, String> {
    if !valid_rev(hash) {
        return Err("That isn't a commit.".into());
    }
    let out = git_in(dir, &["diff-tree", "--no-commit-id", "--name-status", "-r", "-z", "--root", "--no-renames", "-m", "--first-parent", "--no-ext-diff", "--no-textconv", "--relative", hash, "--"])?;
    Ok(name_status(&out))
}

fn blob(dir: &str, rev: &str, path: &str) -> Result<Option<Blob>, String> {
    if !valid_rev(rev) || !visible(path) {
        return Err("That version can't be shown.".into());
    }
    let spec = format!("{rev}:./{path}");
    let Some(size) = git_in(dir, &["cat-file", "-s", &spec]).ok().and_then(|s| s.trim().parse::<u64>().ok()) else { return Ok(None) };
    if size > MAX_BLOB_BYTES {
        return Ok(Some(Blob { text: String::new(), binary: true }));
    }
    let text = git_in(dir, &["cat-file", "blob", &spec])?;
    let binary = text.contains('\0') || (text.is_empty() && size > 0);
    Ok(Some(Blob { text: if binary { String::new() } else { text }, binary }))
}

async fn run<T: Send + 'static>(app: AppHandle, project: String, work: impl FnOnce(&Path) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&project_root(&app.state::<AppState>(), &project)?))
        .await
        .map_err(|e| e.to_string())?
}

fn text(root: &Path) -> String {
    let path = root.to_string_lossy();
    path.strip_prefix(r"\\?\").unwrap_or(&path).to_string()
}

#[tauri::command]
pub async fn code_git(app: AppHandle, project: String) -> Result<GitState, String> {
    run(app, project, |root| state(&text(root))).await
}

#[tauri::command]
pub async fn git_commit(app: AppHandle, project: String, message: String) -> Result<String, String> {
    run(app, project, move |root| commit(&text(root), &message)).await
}

#[tauri::command]
pub async fn git_sync(app: AppHandle, project: String, action: String) -> Result<String, String> {
    run(app, project, move |root| match action.as_str() {
        "fetch" => fetch(&text(root)),
        "pull" => pull(&text(root)),
        "push" => push(&text(root)),
        _ => Err("Unknown action.".into()),
    })
    .await
}

#[tauri::command]
pub async fn git_branch(app: AppHandle, project: String, name: String, create: bool) -> Result<String, String> {
    run(app, project, move |root| switch(&text(root), name.trim(), create)).await
}

#[tauri::command]
pub async fn git_pr(app: AppHandle, project: String, base: String, title: String, body: String) -> Result<PullRequest, String> {
    let all_accounts = app.state::<AppState>().settings.lock().map_err(|e| e.to_string())?.github.all_accounts;
    run(app, project, move |root| open_pr(&text(root), &base, &title, &body, all_accounts)).await
}

#[tauri::command]
pub async fn code_log(app: AppHandle, project: String, path: Option<String>, branch: Option<String>, skip: usize) -> Result<Vec<Commit>, String> {
    run(app, project, move |root| log(&text(root), path.as_deref(), branch.as_deref(), skip)).await
}

#[tauri::command]
pub async fn git_pick(app: AppHandle, project: String, hashes: Vec<String>) -> Result<String, String> {
    run(app, project, move |root| cherry_pick(&text(root), &hashes)).await
}

#[tauri::command]
pub async fn code_commit(app: AppHandle, project: String, hash: String) -> Result<Vec<Change>, String> {
    run(app, project, move |root| commit_files(&text(root), &hash)).await
}

#[tauri::command]
pub async fn code_blob(app: AppHandle, project: String, rev: String, path: String) -> Result<Option<Blob>, String> {
    run(app, project, move |root| blob(&text(root), &rev, &path)).await
}

#[tauri::command]
pub async fn code_search(app: AppHandle, project: String, query: String) -> Result<browse::Search, String> {
    run(app, project, move |root| Ok(browse::search(root, &query))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_and_changes_never_show_secrets_and_revisions_are_checked() {
        let base = std::env::temp_dir().join(format!("jharoka-code-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.to_str().unwrap();
        let git = |args: &[&str]| git_in(dir, &[&["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"], args].concat()).unwrap();
        git(&["init", "-q"]);
        std::fs::write(base.join("a.txt"), "one\n").unwrap();
        std::fs::write(base.join(".env"), "SECRET=1").unwrap();
        git(&["add", "-A", "-f"]);
        assert_eq!(state(dir).unwrap().changes, [Change { path: "a.txt".into(), status: 'U' }]);
        git(&["commit", "-qm", "first"]);
        std::fs::write(base.join("a.txt"), "two\n").unwrap();
        std::fs::write(base.join(".env"), "SECRET=2").unwrap();
        std::fs::write(base.join("new.txt"), "n").unwrap();

        let now = state(dir).unwrap();
        assert!(now.repo);
        assert_eq!(now.changes, [Change { path: "a.txt".into(), status: 'M' }, Change { path: "new.txt".into(), status: 'U' }]);
        let commits = log(dir, None, None, 0).unwrap();
        assert_eq!((commits.len(), commits[0].subject.as_str()), (1, "first"));
        assert_eq!(log(dir, Some("new.txt"), None, 0).unwrap(), []);
        assert_eq!(commit_files(dir, &commits[0].hash).unwrap(), [Change { path: "a.txt".into(), status: 'A' }]);
        assert_eq!(blob(dir, "HEAD", "a.txt").unwrap(), Some(Blob { text: "one\n".into(), binary: false }));
        assert_eq!(blob(dir, &format!("{}^", commits[0].hash), "a.txt").unwrap(), None);
        for (rev, path) in [("HEAD", ".env"), ("HEAD", "../a.txt"), ("--output=x", "a.txt"), ("main", "a.txt")] {
            assert!(blob(dir, rev, path).is_err(), "{rev} {path}");
        }
        assert!(log(dir, Some(".env"), None, 0).is_err());
        assert!(commit_files(dir, "--all").is_err());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn commit_leaves_secrets_out_and_push_publishes_the_branch() {
        let base = std::env::temp_dir().join(format!("jharoka-push-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (work, far) = (base.join("work"), base.join("far"));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::create_dir_all(&far).unwrap();
        let dir = work.to_str().unwrap();
        git_in(far.to_str().unwrap(), &["init", "-q", "--bare"]).unwrap();
        git_in(dir, &["init", "-q"]).unwrap();
        for (key, value) in [("user.name", "t"), ("user.email", "t@example.com"), ("commit.gpgsign", "false")] {
            git_in(dir, &["config", key, value]).unwrap();
        }
        git_in(dir, &["remote", "add", "origin", far.to_str().unwrap()]).unwrap();
        std::fs::write(work.join("a.txt"), "one").unwrap();
        std::fs::write(work.join(".env"), "SECRET=1").unwrap();

        assert!(commit(dir, "  ").is_err());
        assert!(commit(dir, "first").unwrap().contains("Left out 1"));
        let before = state(dir).unwrap();
        assert_eq!((before.upstream.as_str(), before.remote, before.ahead), ("", true, 1));
        push(dir).unwrap();
        let after = state(dir).unwrap();
        assert!(!after.upstream.is_empty());
        assert_eq!((after.ahead, after.behind, after.changes.len()), (0, 0, 0));
        assert_eq!(git_in(dir, &["ls-files"]).unwrap().trim(), "a.txt");
        assert!(commit(dir, "again").unwrap_err().starts_with("Nothing to commit."));
        let main = after.branch.clone();
        assert!(switch(dir, "--orphan", true).is_err() && switch(dir, "no-such", false).is_err());
        switch(dir, "feature/x", true).unwrap();
        std::fs::write(work.join("b.txt"), "two").unwrap();
        commit(dir, "second").unwrap();
        let on = state(dir).unwrap();
        assert_eq!((on.commits.as_slice(), on.branch_changes.len()), (&["second".to_string()][..], usize::from(on.base != "feature/x")));
        switch(dir, &main, false).unwrap();
        fetch(dir).unwrap();
        pull(dir).unwrap();

        let theirs = log(dir, None, Some("feature/x"), 0).unwrap();
        assert_eq!(theirs.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["second"]);
        std::fs::write(work.join("b.txt"), "mine").unwrap();
        commit(dir, "clash").unwrap();
        let hashes = vec![theirs[0].hash.clone()];
        assert!(cherry_pick(dir, &hashes).unwrap_err().contains("b.txt"));
        assert_eq!(state(dir).unwrap().changes, []);
        git_in(dir, &["rm", "-q", "b.txt"]).unwrap();
        commit(dir, "drop").unwrap();
        cherry_pick(dir, &hashes).unwrap();
        assert_eq!(std::fs::read_to_string(work.join("b.txt")).unwrap(), "two");
        assert!(log(dir, None, Some("feature/x"), 0).unwrap().is_empty());
        assert!(cherry_pick(dir, &["--all".to_string()]).is_err() && log(dir, None, Some("--all"), 0).is_err());
        let _ = std::fs::remove_dir_all(base);
    }
}
