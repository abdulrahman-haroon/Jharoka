use crate::{actions, bakeoff, starter};
use serde::Serialize;
use std::path::Path;

const AGENT: &str = "chat";
const SUBJECT_CHARS: usize = 60;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Worktree {
    pub repo: String,
    pub branch: String,
    pub path: String,
    pub base: String,
    pub base_branch: String,
}

impl Worktree {
    pub fn merge_command(&self) -> String {
        format!("git -C \"{}\" merge --no-ff {}", self.repo, self.branch)
    }
}

fn id_of(w: &Worktree) -> Option<&str> {
    w.branch.strip_prefix("jharoka/")?.strip_suffix("-chat").filter(|id| bakeoff::valid_id(id))
}

pub fn removable(w: &Worktree) -> bool {
    id_of(w).is_some_and(|id| Path::new(&w.path).file_name().is_some_and(|n| n.to_string_lossy().ends_with(&format!("-jharoka-{id}-{AGENT}"))))
}

fn text(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn same_folder(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(x), Ok(y)) if x == y)
}

fn clean(repo: &str) -> Result<bool, String> {
    Ok(actions::git_in(repo, &["status", "--porcelain"])?.trim().is_empty())
}

pub fn prepare(dir: &Path) -> Result<Worktree, String> {
    let top = actions::git_in(&text(dir), &["rev-parse", "--show-toplevel"]).map_err(|_| "This project isn't a git repository.".to_string())?;
    let repo = starter::existing_dir(top.trim())?;
    if !same_folder(&repo, dir) {
        return Err("An isolated copy needs the project folder to be the top of its git repository.".into());
    }
    let repo_text = text(&repo);
    if !clean(&repo_text)? {
        return Err("This project has uncommitted changes. Commit or stash them first, so the copy starts from the same code.".into());
    }
    let base = actions::git_in(&repo_text, &["rev-parse", "HEAD"]).map_err(|_| "This repository has no commit yet.".to_string())?.trim().to_string();
    let base_branch = actions::git_in(&repo_text, &["symbolic-ref", "--short", "-q", "HEAD"])
        .map_err(|_| "Switch to a branch first: an isolated copy is merged back into the branch you are on.".to_string())?
        .trim()
        .to_string();
    let (branch, path) = bakeoff::run_names(&repo, &bakeoff::new_id(), AGENT);
    if path.exists() {
        return Err(format!("{} already exists.", path.display()));
    }
    let path_text = text(&path);
    actions::git_in(&repo_text, &["worktree", "add", "-q", "-b", &branch, &path_text, &base])?;
    Ok(Worktree { repo: repo_text, branch, path: path_text, base, base_branch })
}

pub fn discard(w: &Worktree) -> Result<(), String> {
    if !removable(w) {
        return Err("That isn't an isolated copy Jharoka made.".into());
    }
    let _ = actions::git_in(&w.repo, &["worktree", "remove", "--force", &w.path]);
    let _ = actions::git_in(&w.repo, &["branch", "-D", &w.branch]);
    let _ = actions::git_in(&w.repo, &["worktree", "prune"]);
    Ok(())
}

fn subject_of(title: &str) -> String {
    let line: String = title.lines().next().unwrap_or("").chars().filter(|c| !c.is_control()).take(SUBJECT_CHARS).collect();
    let line = line.trim();
    format!("jharoka: {}", if line.is_empty() { "task" } else { line })
}

pub fn accept(w: &Worktree, title: &str) -> Result<String, String> {
    if !removable(w) {
        return Err("That isn't an isolated copy Jharoka made.".into());
    }
    let kept = || format!("Nothing was lost: the work is on branch {} (folder {}).", w.branch, w.path);
    if !clean(&w.path)? {
        actions::git_in(&w.path, &["add", "-A"])?;
        actions::git_in(&w.path, &["commit", "-q", "-m", &subject_of(title)]).map_err(|e| format!("Couldn't save the copy's changes: {e}"))?;
    }
    if !clean(&w.repo)? {
        return Err(format!("The project has uncommitted changes now. Commit or stash them, then accept again. {}", kept()));
    }
    let on = actions::git_in(&w.repo, &["symbolic-ref", "--short", "-q", "HEAD"]).unwrap_or_default();
    if on.trim() != w.base_branch {
        return Err(format!("The project is no longer on {}. Switch back, then accept again. {}", w.base_branch, kept()));
    }
    if let Err(e) = actions::git_in(&w.repo, &["merge", "--no-ff", "--no-edit", &w.branch]) {
        let _ = actions::git_in(&w.repo, &["merge", "--abort"]);
        return Err(format!("The merge didn't go through ({e}). It was undone. {} To merge by hand: {}", kept(), w.merge_command()));
    }
    let _ = actions::git_in(&w.repo, &["worktree", "remove", "--force", &w.path]);
    let _ = actions::git_in(&w.repo, &["branch", "-d", &w.branch]);
    let _ = actions::git_in(&w.repo, &["worktree", "prune"]);
    Ok(format!("Merged into {}.", w.base_branch))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) -> String {
        actions::git_in(&text(dir), args).unwrap()
    }

    fn repo(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-iso-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q", "-b", "main"]);
        git(&dir, &["config", "user.name", "Tester"]);
        git(&dir, &["config", "user.email", "tester@example.com"]);
        git(&dir, &["config", "commit.gpgsign", "false"]);
        fs::write(dir.join("README.md"), "one\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "init"]);
        dir
    }

    fn cleanup(dir: &Path, w: &Worktree) {
        let _ = fs::remove_dir_all(&w.path);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn only_copies_made_here_can_be_removed() {
        let dir = repo("names");
        let w = prepare(&dir).unwrap();
        assert!(removable(&w));
        assert!(!removable(&Worktree { branch: "main".into(), ..w.clone() }));
        assert!(!removable(&Worktree { path: text(&dir), ..w.clone() }));
        assert!(!removable(&Worktree { branch: "jharoka/zzzzzzzz-chat".into(), ..w.clone() }));
        assert!(accept(&Worktree { path: text(&dir), ..w.clone() }, "x").is_err());
        assert!(discard(&Worktree { branch: "main".into(), ..w.clone() }).is_err());
        discard(&w).unwrap();
        cleanup(&dir, &w);
    }

    #[test]
    fn a_copy_needs_a_clean_branch_checkout_at_the_top_of_the_repository() {
        let dir = repo("refuse");
        fs::write(dir.join("README.md"), "dirty\n").unwrap();
        assert!(prepare(&dir).unwrap_err().contains("uncommitted"));
        git(&dir, &["checkout", "-q", "--", "README.md"]);
        fs::create_dir_all(dir.join("sub")).unwrap();
        assert!(prepare(&dir.join("sub")).unwrap_err().contains("top of its git repository"));
        git(&dir, &["checkout", "-q", "--detach"]);
        assert!(prepare(&dir).unwrap_err().contains("branch"));
        let plain = std::env::temp_dir().join(format!("jharoka-iso-{}-plain", std::process::id()));
        fs::create_dir_all(&plain).unwrap();
        assert!(prepare(&plain).is_err());
        fs::remove_dir_all(&plain).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn accepting_commits_the_copy_merges_it_and_cleans_up() {
        let dir = repo("accept");
        let w = prepare(&dir).unwrap();
        assert!(Path::new(&w.path).is_dir());
        fs::write(Path::new(&w.path).join("notes.txt"), "hello\n").unwrap();
        assert!(!dir.join("notes.txt").exists());
        assert_eq!(accept(&w, "Add notes\nmore").unwrap(), "Merged into main.");
        assert_eq!(fs::read_to_string(dir.join("notes.txt")).unwrap().trim_end(), "hello");
        assert!(!Path::new(&w.path).exists());
        assert!(git(&dir, &["branch", "--list", &w.branch]).trim().is_empty());
        assert!(git(&dir, &["log", "--format=%s", "-n", "3"]).contains("jharoka: Add notes"));
        cleanup(&dir, &w);
    }

    #[test]
    fn discarding_removes_the_copy_and_its_branch() {
        let dir = repo("discard");
        let w = prepare(&dir).unwrap();
        fs::write(Path::new(&w.path).join("lost.txt"), "x\n").unwrap();
        discard(&w).unwrap();
        assert!(!Path::new(&w.path).exists());
        assert!(git(&dir, &["branch", "--list", &w.branch]).trim().is_empty());
        assert!(!dir.join("lost.txt").exists());
        cleanup(&dir, &w);
    }

    #[test]
    fn a_dirty_project_or_a_conflict_keeps_everything() {
        let dir = repo("keep");
        let w = prepare(&dir).unwrap();
        fs::write(Path::new(&w.path).join("README.md"), "from the copy\n").unwrap();
        fs::write(dir.join("other.txt"), "dirty\n").unwrap();
        let err = accept(&w, "Edit").unwrap_err();
        assert!(err.contains("uncommitted") && err.contains(&w.branch));
        assert!(Path::new(&w.path).is_dir());
        fs::remove_file(dir.join("other.txt")).unwrap();
        fs::write(dir.join("README.md"), "from the project\n").unwrap();
        git(&dir, &["commit", "-q", "-am", "change"]);
        let err = accept(&w, "Edit").unwrap_err();
        assert!(err.contains("undone") && err.contains("merge --no-ff"));
        assert!(git(&dir, &["status", "--porcelain"]).trim().is_empty());
        assert!(Path::new(&w.path).is_dir());
        assert!(!git(&dir, &["branch", "--list", &w.branch]).trim().is_empty());
        discard(&w).unwrap();
        cleanup(&dir, &w);
    }

    #[test]
    fn moving_off_the_branch_stops_the_merge() {
        let dir = repo("moved");
        let w = prepare(&dir).unwrap();
        fs::write(Path::new(&w.path).join("a.txt"), "a\n").unwrap();
        git(&dir, &["checkout", "-q", "-b", "elsewhere"]);
        assert!(accept(&w, "A").unwrap_err().contains("no longer on main"));
        discard(&w).unwrap();
        cleanup(&dir, &w);
    }

    #[test]
    fn commit_subjects_are_one_short_clean_line() {
        assert_eq!(subject_of("Fix totals\nsecond line"), "jharoka: Fix totals");
        assert_eq!(subject_of(""), "jharoka: task");
        assert_eq!(subject_of("a\u{7}b"), "jharoka: ab");
        assert_eq!(subject_of(&"x".repeat(200)).chars().count(), "jharoka: ".len() + SUBJECT_CHARS);
    }
}
