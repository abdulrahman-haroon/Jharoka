//! Project groups: projects sorted by the GitHub account they belong to. The automatic group comes
//! from the project's own `.git/config` (the SSH profile name, else the repository owner); the user
//! can rename a group and move a project. Kept in `<app data>/groups.json`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

pub const NONE: &str = "other";
const MAX_ENTRIES: usize = 500;

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
pub struct Groups {
    /// group key → name shown
    pub labels: BTreeMap<String, String>,
    /// project name → group key
    pub moves: BTreeMap<String, String>,
}

pub fn load(path: &Path) -> Groups {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn valid_key(key: &str) -> bool {
    (1..=40).contains(&key.len()) && key.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.'))
}

/// Group of a project from its git remote: SSH profile first (it tells personal from work even
/// when the owner is the same), then the owner; `other` when there is no GitHub remote.
pub fn auto_key(folder: &Path) -> String {
    crate::github::find_repo(folder)
        .map(|r| r.alias.unwrap_or_else(|| r.repo.split('/').next().unwrap_or_default().to_string()).to_ascii_lowercase())
        .filter(|k| valid_key(k))
        .unwrap_or_else(|| NONE.into())
}

pub fn group_of(g: &Groups, project: &str, folder: &Path) -> String {
    g.moves.get(project).cloned().unwrap_or_else(|| auto_key(folder))
}

pub fn rename(g: &mut Groups, key: &str, label: &str) -> Result<(), String> {
    let label = label.trim();
    if !valid_key(key) || label.chars().count() > 30 || label.chars().any(char::is_control) {
        return Err("That name can't be used.".into());
    }
    if label.is_empty() {
        g.labels.remove(key);
    } else {
        g.labels.insert(key.into(), label.into());
    }
    Ok(())
}

/// `key` empty puts the project back in its automatic group.
pub fn assign(g: &mut Groups, project: &str, key: &str) -> Result<(), String> {
    if project.is_empty() || project.chars().count() > 200 || (!key.is_empty() && !valid_key(key)) {
        return Err("Unknown project or group.".into());
    }
    if key.is_empty() {
        g.moves.remove(project);
    } else if g.moves.len() >= MAX_ENTRIES && !g.moves.contains_key(project) {
        return Err("Too many moved projects.".into());
    } else {
        g.moves.insert(project.into(), key.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_plain_and_renames_clear() {
        assert!(valid_key("personal") && valid_key("acme-corp") && !valid_key("Bad Key") && !valid_key("") && !valid_key("../x"));
        let mut g = Groups::default();
        rename(&mut g, "personal", "  Home  ").unwrap();
        assert_eq!(g.labels["personal"], "Home");
        rename(&mut g, "personal", "").unwrap();
        assert!(g.labels.is_empty());
        assert!(rename(&mut g, "x y", "a").is_err() && rename(&mut g, "x", &"a".repeat(31)).is_err());
    }

    #[test]
    fn moves_and_resets() {
        let mut g = Groups::default();
        assign(&mut g, "web", "work").unwrap();
        assert_eq!(group_of(&g, "web", Path::new("no-such-folder")), "work");
        assert_eq!(group_of(&g, "api", Path::new("no-such-folder")), NONE);
        assign(&mut g, "web", "").unwrap();
        assert!(g.moves.is_empty() && assign(&mut g, "web", "No Good").is_err());
    }
}
