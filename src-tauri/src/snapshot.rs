use crate::actions::{git_in, git_with_index, git_write};
use crate::browse;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

const KEEP: usize = 200;
const MAX_UNTRACKED_BYTES: u64 = 10 * 1024 * 1024;
const MAX_EXCLUDED: usize = 200;
const MAX_FILES: usize = 500;
const MAX_PATCH_CHARS: usize = 200_000;
const SAME_PROMPT_MS: i64 = 3_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct FileChange {
    pub path: String,
    pub status: char,
    pub add: u64,
    pub del: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Record {
    pub at: i64,
    pub done: i64,
    pub session: String,
    pub cwd: String,
    pub before: String,
    pub after: String,
    pub restore: bool,
    pub files: Vec<FileChange>,
}

pub struct Store {
    file: PathBuf,
    scratch: PathBuf,
    records: Mutex<Vec<Record>>,
    git: Mutex<()>,
}

pub fn tree(dir: &str, scratch: &Path) -> Option<String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let top = git_in(dir, &["rev-parse", "--show-toplevel"]).ok()?.trim().to_string();
    let untracked = git_in(&top, &["ls-files", "-z", "--others", "--exclude-standard"]).ok()?;
    let exclude: Vec<String> = untracked
        .split('\0')
        .filter(|p| !p.is_empty())
        .filter(|p| p.split('/').any(browse::hidden) || std::fs::metadata(Path::new(&top).join(p)).is_ok_and(|m| m.len() > MAX_UNTRACKED_BYTES))
        .map(|p| format!(":(exclude,literal){p}"))
        .collect();
    if exclude.len() > MAX_EXCLUDED {
        return None;
    }
    std::fs::create_dir_all(scratch).ok()?;
    let index = scratch.join(format!("index-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let real = git_in(&top, &["rev-parse", "--git-path", "index"]).ok()?;
    let _ = std::fs::copy(Path::new(&top).join(real.trim()), &index);
    let mut add = vec!["add", "-A", "--", "."];
    add.extend(exclude.iter().map(String::as_str));
    let tree = git_with_index(&top, &index, &add).and_then(|_| git_with_index(&top, &index, &["write-tree"]));
    let _ = std::fs::remove_file(&index);
    tree.ok().map(|t| t.trim().to_string())
}

fn files(dir: &str, from: &str, to: &str) -> Vec<FileChange> {
    let diff = |kind: &str| git_in(dir, &["diff", kind, "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", from, to, "--"]).unwrap_or_default();
    let names = diff("--name-status");
    let mut fields = names.split('\0').filter(|f| !f.is_empty());
    let mut status = std::collections::HashMap::new();
    while let (Some(letter), Some(path)) = (fields.next(), fields.next()) {
        status.insert(path.to_string(), letter.chars().next().unwrap_or('M'));
    }
    diff("--numstat")
        .split('\0')
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let (add, del, path) = (parts.next()?, parts.next()?, parts.next()?);
            (!path.split('/').any(browse::hidden)).then(|| FileChange {
                path: path.to_string(),
                status: status.get(path).copied().unwrap_or('M'),
                add: add.parse().unwrap_or(0),
                del: del.parse().unwrap_or(0),
            })
        })
        .take(MAX_FILES)
        .collect()
}

fn inside(dir: &str, path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(path);
    if path.is_empty() || relative.is_absolute() || !relative.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("That path isn't inside the project.".into());
    }
    let root = Path::new(dir).canonicalize().map_err(|e| e.to_string())?;
    let full = root.join(relative);
    let parent = full.ancestors().skip(1).find(|p| p.exists()).ok_or("That folder is gone.")?;
    if !parent.canonicalize().map_err(|e| e.to_string())?.starts_with(&root) {
        return Err("That path leads outside the project.".into());
    }
    Ok(full)
}

fn set_ref(dir: &str, at: i64, side: &str, tree: &str) -> bool {
    git_write(dir, &["update-ref", &format!("refs/jharoka/{at}/{side}"), tree]).is_ok()
}

fn drop_refs(record: &Record) {
    for side in ["before", "after"] {
        let _ = git_write(&record.cwd, &["update-ref", "-d", &format!("refs/jharoka/{}/{side}", record.at)]);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Store {
    pub fn load(data: &Path) -> Store {
        let file = data.join("turns.json");
        let records = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Store { file, scratch: data.join("turns-tmp"), records: Mutex::new(records), git: Mutex::new(()) }
    }

    pub fn list(&self) -> Vec<Record> {
        lock(&self.records).clone()
    }

    pub fn get(&self, at: i64) -> Result<Record, String> {
        lock(&self.records).iter().find(|r| r.at == at).cloned().ok_or_else(|| "That turn has no snapshot any more.".into())
    }

    fn save(&self, records: &[Record]) {
        let tmp = self.file.with_extension("tmp");
        if let Ok(text) = serde_json::to_string(records) {
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, &self.file);
            }
        }
    }

    pub fn begin(&self, cwd: &str, session: &str, at: i64) -> Option<i64> {
        let _git = lock(&self.git);
        let twice = |r: &Record| r.done == 0 && !r.restore && r.cwd == cwd && (r.session == session || r.session.is_empty()) && at - r.at < SAME_PROMPT_MS;
        if lock(&self.records).iter().any(twice) {
            return None;
        }
        self.begin_locked(cwd, session, at, false)
    }

    fn begin_locked(&self, cwd: &str, session: &str, mut at: i64, restore: bool) -> Option<i64> {
        let before = tree(cwd, &self.scratch)?;
        while self.get(at).is_ok() {
            at += 1;
        }
        if !set_ref(cwd, at, "before", &before) {
            return None;
        }
        let mut records = lock(&self.records);
        records.push(Record { at, session: session.into(), cwd: cwd.into(), before, restore, ..Record::default() });
        while records.len() > KEEP {
            drop_refs(&records.remove(0));
        }
        self.save(&records);
        Some(at)
    }

    pub fn finish(&self, cwd: &str, session: &str, now: i64) {
        let _git = lock(&self.git);
        let open = lock(&self.records)
            .iter()
            .rev()
            .find(|r| r.done == 0 && r.cwd == cwd && (r.session == session || r.session.is_empty()))
            .cloned();
        if let Some(record) = open {
            self.finish_locked(&record, session, now);
        }
    }

    fn finish_locked(&self, open: &Record, session: &str, now: i64) {
        let Some(after) = tree(&open.cwd, &self.scratch) else { return };
        let changed = files(&open.cwd, &open.before, &after);
        if !changed.is_empty() {
            set_ref(&open.cwd, open.at, "after", &after);
        } else {
            drop_refs(open);
        }
        let mut records = lock(&self.records);
        if let Some(r) = records.iter_mut().find(|r| r.at == open.at) {
            r.done = now.max(r.at);
            r.after = after;
            r.files = changed;
            if !session.is_empty() {
                r.session = session.into();
            }
        }
        self.save(&records);
    }

    pub fn patch(&self, at: i64, path: &str) -> Result<String, String> {
        let record = self.get(at)?;
        if !record.files.iter().any(|f| f.path == path) {
            return Err("That file didn't change in this turn.".into());
        }
        let spec = format!(":(literal){path}");
        let patch = git_in(&record.cwd, &["diff", "--no-color", "--no-renames", "--no-ext-diff", "--no-textconv", "--relative", &record.before, &record.after, "--", &spec])?;
        Ok(patch.chars().take(MAX_PATCH_CHARS).collect())
    }

    pub fn changed_since(&self, at: i64) -> Result<Vec<String>, String> {
        let record = self.get(at)?;
        let _git = lock(&self.git);
        let now = tree(&record.cwd, &self.scratch).ok_or("This folder can't be read by git.")?;
        let later = files(&record.cwd, &record.after, &now);
        Ok(later.into_iter().map(|f| f.path).filter(|p| record.files.iter().any(|f| &f.path == p)).collect())
    }

    pub fn restore(&self, at: i64, paths: &[String], now: i64) -> Result<usize, String> {
        let record = self.get(at)?;
        let chosen: Vec<&FileChange> = record.files.iter().filter(|f| paths.is_empty() || paths.contains(&f.path)).collect();
        if chosen.is_empty() || (!paths.is_empty() && chosen.len() != paths.len()) {
            return Err("Pick files that changed in this turn.".into());
        }
        let _git = lock(&self.git);
        let safety = self.begin_locked(&record.cwd, "", now, true).ok_or("Couldn't save the current files first, so nothing was changed.")?;
        let mut failed = None;
        for file in &chosen {
            let done = inside(&record.cwd, &file.path).and_then(|full| {
                if file.status == 'A' {
                    match std::fs::remove_file(&full) {
                        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                        _ => Ok(()),
                    }
                } else {
                    let source = format!("--source={}", record.before);
                    git_write(&record.cwd, &["restore", &source, "--worktree", "--", &format!(":(literal){}", file.path)])
                }
            });
            failed = failed.or(done.err().map(|e| format!("{}: {e}", file.path)));
        }
        let open = self.get(safety)?;
        self.finish_locked(&open, "", now);
        match failed {
            Some(why) => Err(why),
            None => Ok(chosen.len()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(name: &str) -> (PathBuf, String) {
        let root = std::env::temp_dir().join(format!("jharoka-snap-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join("repo");
        std::fs::create_dir_all(dir.join("src")).unwrap();
        let dir_text = dir.to_string_lossy().into_owned();
        for args in [&["init", "-q"][..], &["config", "user.email", "t@example.com"], &["config", "user.name", "t"], &["config", "core.autocrlf", "false"]] {
            git_write(&dir_text, args).unwrap();
        }
        std::fs::write(dir.join("src/a.txt"), "one\n").unwrap();
        std::fs::write(dir.join("src/gone.txt"), "keep me\n").unwrap();
        git_write(&dir_text, &["add", "-A"]).unwrap();
        git_write(&dir_text, &["commit", "-qm", "start"]).unwrap();
        (root, dir_text)
    }

    #[test]
    fn a_turn_can_be_undone_and_the_undo_can_be_undone() {
        let (root, dir) = repo("undo");
        let at = |p: &str| Path::new(&dir).join(p);
        let read = |p: &str| std::fs::read_to_string(at(p)).ok();
        std::fs::write(at("src/a.txt"), "uncommitted\n").unwrap();
        std::fs::write(at(".env"), "SECRET=1\n").unwrap();
        let head = git_in(&dir, &["rev-parse", "HEAD"]).unwrap();
        let store = Store::load(&root);
        let turn = store.begin(&dir, "s1", 1_000).unwrap();
        std::fs::write(at("src/a.txt"), "agent\n").unwrap();
        std::fs::remove_file(at("src/gone.txt")).unwrap();
        std::fs::write(at("src/new.txt"), "new\n").unwrap();
        store.finish(&dir, "s1", 2_000);

        let record = store.get(turn).unwrap();
        let changed: Vec<_> = record.files.iter().map(|f| (f.path.as_str(), f.status)).collect();
        assert_eq!(changed, [("src/a.txt", 'M'), ("src/gone.txt", 'D'), ("src/new.txt", 'A')]);
        assert!(store.patch(turn, "src/a.txt").unwrap().contains("+agent"));
        assert!(store.patch(turn, ".env").is_err());
        assert!(git_in(&dir, &["ls-tree", "-r", "--name-only", &record.after]).unwrap().lines().all(|l| l != ".env"));

        assert!(store.restore(turn, &["../outside".into()], 3_000).is_err());
        assert_eq!(store.restore(turn, &[], 3_000), Ok(3));
        assert_eq!((read("src/a.txt"), read("src/gone.txt"), read("src/new.txt")), (Some("uncommitted\n".into()), Some("keep me\n".into()), None));
        assert_eq!(read(".env"), Some("SECRET=1\n".into()));
        assert_eq!(git_in(&dir, &["rev-parse", "HEAD"]).unwrap(), head);
        assert_eq!(git_in(&dir, &["diff", "--cached", "--name-only"]).unwrap(), "");

        let undo = store.list().into_iter().find(|r| r.restore).unwrap();
        store.restore(undo.at, &["src/a.txt".into()], 4_000).unwrap();
        assert_eq!(read("src/a.txt"), Some("agent\n".into()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_without_git_gets_no_snapshot() {
        let root = std::env::temp_dir().join(format!("jharoka-snap-plain-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        assert_eq!(Store::load(&root).begin(&root.to_string_lossy(), "s", 1), None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
