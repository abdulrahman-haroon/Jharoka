//! Agent bake-off: one task given to several agents, each in its own git worktree on its own
//! branch, so their results can be compared and one kept. Pure helpers and the saved record;
//! git and launching live in actions.rs (the only module that starts processes).

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const TASK_FILE: &str = "JHAROKA-TASK.md";
pub const TASK_LAUNCH_LINE: &str = "Read JHAROKA-TASK.md in this folder and do the task it describes. Do not commit that file.";
pub const MIN_TASK: usize = 10;
pub const MAX_TASK: usize = 2000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Run {
    pub agent: String,
    pub branch: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Bakeoff {
    pub id: String,
    /// First part of the task, for the list.
    pub task: String,
    pub repo: String,
    /// Commit every run started from.
    pub base: String,
    pub created: String,
    pub runs: Vec<Run>,
    /// The agent whose branch was kept; the others were removed.
    #[serde(default)]
    pub kept: Option<String>,
}

pub fn new_id() -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos() ^ (d.as_secs() as u32));
    format!("{:08x}", nanos ^ std::process::id().rotate_left(16))
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 8 && id.chars().all(|c| c.is_ascii_hexdigit())
}

/// Branch and worktree folder for one run. The folder sits next to the repository, not inside it.
pub fn run_names(repo: &Path, id: &str, agent: &str) -> (String, PathBuf) {
    let name = repo.file_name().map_or_else(|| "repo".to_string(), |n| n.to_string_lossy().into_owned());
    let dir = repo.parent().unwrap_or(repo).join(format!("{name}-jharoka-{id}-{agent}"));
    (format!("jharoka/{id}-{agent}"), dir)
}

/// Only what this module created may be removed: the branch and folder names must have the shape
/// `run_names` gives, whatever the saved file says.
pub fn removable(b: &Bakeoff, r: &Run) -> bool {
    valid_id(&b.id)
        && r.branch == format!("jharoka/{}-{}", b.id, r.agent)
        && Path::new(&r.path).file_name().is_some_and(|n| n.to_string_lossy().ends_with(&format!("-jharoka-{}-{}", b.id, r.agent)))
}

/// A folder one of our worktrees lives in (`<repo>-jharoka-<id>-<agent>`): it is a copy, not a project.
pub fn is_run_folder(name: &str) -> bool {
    name.rsplit_once("-jharoka-").is_some_and(|(_, rest)| rest.split_once('-').is_some_and(|(id, agent)| valid_id(id) && !agent.is_empty()))
}

/// "3 files changed, 76 insertions(+), 3 deletions(-)" → (files, insertions, deletions).
pub fn parse_shortstat(text: &str) -> (u32, u32, u32) {
    let n = |word: &str| text.split(',').find(|p| p.contains(word)).and_then(|p| p.split_whitespace().next()).and_then(|v| v.parse().ok()).unwrap_or(0);
    (n("file"), n("insertion"), n("deletion"))
}

pub fn load(path: &Path) -> Vec<Bakeoff> {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(path: &Path, all: &[Bakeoff]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(all).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bake() -> Bakeoff {
        let repo = Path::new("C:/code/shop");
        let runs = ["claude", "codex"].iter().map(|a| {
            let (branch, path) = run_names(repo, "0a1b2c3d", a);
            Run { agent: a.to_string(), branch, path: path.to_string_lossy().into_owned() }
        });
        Bakeoff { id: "0a1b2c3d".into(), task: "t".into(), repo: "C:/code/shop".into(), base: "abc".into(), created: "x".into(), runs: runs.collect(), kept: None }
    }

    #[test]
    fn runs_get_sibling_folders_and_prefixed_branches() {
        let b = bake();
        assert_eq!(b.runs[0].branch, "jharoka/0a1b2c3d-claude");
        assert!(b.runs[0].path.replace('\\', "/").ends_with("C:/code/shop-jharoka-0a1b2c3d-claude") || b.runs[0].path.replace('\\', "/").ends_with("code/shop-jharoka-0a1b2c3d-claude"));
        assert!(b.runs.iter().all(|r| removable(&b, r)));
    }

    #[test]
    fn a_tampered_record_cannot_remove_other_folders_or_branches() {
        let b = bake();
        let mut r = b.runs[0].clone();
        r.path = "C:/Users/someone/Documents".into();
        assert!(!removable(&b, &r));
        let mut r = b.runs[0].clone();
        r.branch = "main".into();
        assert!(!removable(&b, &r));
        let mut evil = bake();
        evil.id = "../../x".into();
        assert!(!removable(&evil, &evil.runs[0].clone()));
    }

    #[test]
    fn shortstat_is_read_with_missing_parts() {
        assert_eq!(parse_shortstat(" 3 files changed, 76 insertions(+), 3 deletions(-)\n"), (3, 76, 3));
        assert_eq!(parse_shortstat(" 1 file changed, 2 insertions(+)\n"), (1, 2, 0));
        assert_eq!(parse_shortstat(""), (0, 0, 0));
    }

    #[test]
    fn worktree_folders_are_recognized_by_their_name() {
        assert!(is_run_folder("shop-api-jharoka-0a1b2c3d-chat"));
        assert!(is_run_folder("shop-jharoka-0a1b2c3d-claude"));
        assert!(!is_run_folder("shop-api"));
        assert!(!is_run_folder("shop-jharoka-xyz-chat"));
        assert!(!is_run_folder("shop-jharoka-0a1b2c3d"));
        assert!(!is_run_folder("jharoka"));
    }

    #[test]
    fn the_record_round_trips_and_a_broken_file_is_empty() {
        let dir = std::env::temp_dir().join(format!("jharoka-bake-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("bakeoffs.json");
        assert!(load(&file).is_empty());
        save(&file, &[bake()]).unwrap();
        assert_eq!(load(&file), vec![bake()]);
        fs::write(&file, "{nope").unwrap();
        assert!(load(&file).is_empty());
        fs::remove_dir_all(&dir).unwrap();
        assert!(valid_id(&new_id()));
    }
}
