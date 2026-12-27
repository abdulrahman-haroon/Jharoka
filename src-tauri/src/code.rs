use crate::actions::git_in;
use crate::assistant::project_root;
use crate::{AppState, browse};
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
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Commit {
    pub hash: String,
    pub short: String,
    pub author: String,
    pub at: i64,
    pub subject: String,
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
    Ok(GitState { repo: true, branch, changes })
}

fn log(dir: &str, path: Option<&str>, skip: usize) -> Result<Vec<Commit>, String> {
    if path.is_some_and(|p| !visible(p)) {
        return Err("That file is hidden because it may hold secrets.".into());
    }
    let count = format!("--max-count={PAGE}");
    let skip = format!("--skip={skip}");
    let spec = format!(":(literal){}", path.unwrap_or("."));
    let out = git_in(dir, &["log", "--no-show-signature", "--no-color", &count, &skip, "--format=%H%x1f%h%x1f%an%x1f%at%x1f%s%x1e", "--", &spec])?;
    Ok(out
        .split('\x1e')
        .filter_map(|record| {
            let mut f = record.trim_start().split('\x1f');
            Some(Commit { hash: f.next()?.to_string(), short: f.next()?.to_string(), author: f.next()?.to_string(), at: f.next()?.parse().ok()?, subject: f.next()?.to_string() })
        })
        .collect())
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
pub async fn code_log(app: AppHandle, project: String, path: Option<String>, skip: usize) -> Result<Vec<Commit>, String> {
    run(app, project, move |root| log(&text(root), path.as_deref(), skip)).await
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
        let commits = log(dir, None, 0).unwrap();
        assert_eq!((commits.len(), commits[0].subject.as_str()), (1, "first"));
        assert_eq!(log(dir, Some("new.txt"), 0).unwrap(), []);
        assert_eq!(commit_files(dir, &commits[0].hash).unwrap(), [Change { path: "a.txt".into(), status: 'A' }]);
        assert_eq!(blob(dir, "HEAD", "a.txt").unwrap(), Some(Blob { text: "one\n".into(), binary: false }));
        assert_eq!(blob(dir, &format!("{}^", commits[0].hash), "a.txt").unwrap(), None);
        for (rev, path) in [("HEAD", ".env"), ("HEAD", "../a.txt"), ("--output=x", "a.txt"), ("main", "a.txt")] {
            assert!(blob(dir, rev, path).is_err(), "{rev} {path}");
        }
        assert!(log(dir, Some(".env"), 0).is_err());
        assert!(commit_files(dir, "--all").is_err());
        let _ = std::fs::remove_dir_all(base);
    }
}
