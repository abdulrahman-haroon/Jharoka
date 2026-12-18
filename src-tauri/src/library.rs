//! What AgentPulse itself keeps about sessions, all inside its own data folder:
//! - `organize.json`: your names, notes, tags, pins and archive flags
//! - `saved/<session id>.json`: copies of conversations, only while "Keep history" is on
//!
//! Agent logs are never touched.

use crate::logs;
use crate::stats::SessionRow;
use crate::transcript::Message;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Marks {
    pub name: String,
    pub note: String,
    pub tags: Vec<String>,
    pub pinned: bool,
    pub archived: bool,
}

pub type Organize = HashMap<String, Marks>;

/// Session ids become file names and map keys: letters, digits, '-' and '_' only.
pub fn safe_id(id: &str) -> bool {
    (1..=100).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn tidy(m: Marks) -> Marks {
    let mut tags: Vec<String> = Vec::new();
    for t in &m.tags {
        let t = logs::one_line(t, 30).to_lowercase();
        if !t.is_empty() && !tags.contains(&t) && tags.len() < 10 {
            tags.push(t);
        }
    }
    Marks { name: logs::one_line(&m.name, 80), note: m.note.chars().take(4000).collect(), tags, ..m }
}

/// A damaged file is set aside, not overwritten by the next change.
pub fn load(path: &Path) -> Organize {
    let Ok(text) = fs::read_to_string(path) else { return Organize::new() };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        let _ = fs::rename(path, path.with_extension("json.bad"));
        Organize::new()
    })
}

/// Saves one session's marks (empty ones are removed). Memory changes only if the write worked.
pub fn set(all: &mut Organize, path: &Path, id: &str, marks: Marks) -> Result<Marks, String> {
    if !safe_id(id) {
        return Err("Unknown session.".into());
    }
    let marks = tidy(marks);
    let mut next = all.clone();
    if marks == Marks::default() {
        next.remove(id);
    } else {
        next.insert(id.to_string(), marks.clone());
    }
    write_atomic(path, &serde_json::to_string_pretty(&next).map_err(|e| e.to_string())?)?;
    *all = next;
    Ok(marks)
}

#[derive(Serialize, Deserialize)]
pub struct Saved {
    pub row: SessionRow,
    pub messages: Vec<Message>,
}

fn saved_path(dir: &Path, id: &str) -> Option<PathBuf> {
    safe_id(id).then(|| dir.join(format!("{id}.json")))
}

pub fn load_saved(dir: &Path, id: &str) -> Option<Saved> {
    serde_json::from_str(&fs::read_to_string(saved_path(dir, id)?).ok()?).ok()
}

/// `<id>.row.json` repeats the list row, so listing never reads the conversations.
fn row_path(dir: &Path, id: &str) -> Option<PathBuf> {
    safe_id(id).then(|| dir.join(format!("{id}.row.json")))
}

pub fn load_saved_row(dir: &Path, id: &str) -> Option<SessionRow> {
    serde_json::from_str(&fs::read_to_string(row_path(dir, id)?).ok()?).ok()
}

/// Writes only when there are more messages than before: unchanged copies aren't rewritten, and a
/// log the agent has pruned since never shortens one.
pub fn save_copy(dir: &Path, copy: &Saved) -> Result<(), String> {
    let path = saved_path(dir, &copy.row.id).ok_or("Unknown session.")?;
    if copy.messages.is_empty() || load_saved(dir, &copy.row.id).is_some_and(|old| old.messages.len() >= copy.messages.len()) {
        return Ok(());
    }
    write_atomic(&path, &serde_json::to_string(copy).map_err(|e| e.to_string())?)?;
    let row = row_path(dir, &copy.row.id).ok_or("Unknown session.")?;
    write_atomic(&row, &serde_json::to_string(&copy.row).map_err(|e| e.to_string())?)
}

pub fn saved_ids(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json").filter(|id| safe_id(id)).map(str::to_string))
        .collect()
}

/// Removes the saved copies only (our files in our folder). Returns how many.
pub fn delete_saved(dir: &Path) -> Result<usize, String> {
    let count = saved_ids(dir).len();
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name();
        let Some(name) = name.to_str() else { continue };
        // Also rows and half-written `.tmp` files left by a crash: they hold conversation text.
        let Some(stem) = name.strip_suffix(".json").or_else(|| name.strip_suffix(".tmp")) else { continue };
        if safe_id(stem.strip_suffix(".row").unwrap_or(stem)) {
            fs::remove_file(e.path()).map_err(|e| e.to_string())?;
        }
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logs::Provider;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("agentpulse-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn marks_are_tidied_saved_and_removed_when_empty() {
        let dir = temp("organize");
        let path = dir.join("organize.json");
        let mut all = load(&path);
        let m = Marks { name: "  My\nfix ".into(), tags: vec!["Bug".into(), "bug".into(), " ".into()], pinned: true, ..Default::default() };
        let saved = set(&mut all, &path, "s1", m).unwrap();
        assert_eq!((saved.name.as_str(), saved.tags.as_slice()), ("My fix", ["bug".to_string()].as_slice()));
        assert_eq!(load(&path), all);
        set(&mut all, &path, "s1", Marks::default()).unwrap();
        assert!(load(&path).is_empty());
        assert!(set(&mut all, &path, "../x", Marks::default()).is_err());
        fs::write(&path, "{broken").unwrap();
        assert!(load(&path).is_empty());
        assert_eq!(fs::read_to_string(path.with_extension("json.bad")).unwrap(), "{broken");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saved_copies_never_shrink_and_can_be_deleted() {
        let dir = temp("saved");
        let copy = |n: usize| Saved {
            row: SessionRow { id: "s1".into(), provider: Provider::Codex, ..Default::default() },
            messages: (0..n).map(|i| Message { role: "you".into(), text: i.to_string(), at: String::new() }).collect(),
        };
        save_copy(&dir, &copy(0)).unwrap();
        assert!(saved_ids(&dir).is_empty());
        save_copy(&dir, &copy(3)).unwrap();
        save_copy(&dir, &copy(1)).unwrap();
        assert_eq!(load_saved(&dir, "s1").unwrap().messages.len(), 3);
        assert_eq!(load_saved_row(&dir, "s1").unwrap().provider, Provider::Codex);
        assert!(load_saved(&dir, "../s1").is_none());
        fs::write(dir.join("keep.txt"), "x").unwrap();
        fs::write(dir.join("s2.tmp"), "half written").unwrap();
        assert_eq!(delete_saved(&dir).unwrap(), 1);
        assert_eq!(fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name()).collect::<Vec<_>>(), ["keep.txt"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
