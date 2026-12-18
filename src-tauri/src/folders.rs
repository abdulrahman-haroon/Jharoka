use crate::library;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const MAX_FOLDERS: usize = 100;
const MAX_REPO_PART: usize = 100;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Folder {
    pub name: String,
    pub path: String,
}

pub fn load(path: &Path) -> Vec<Folder> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        let _ = std::fs::rename(path, path.with_extension("json.bad"));
        Vec::new()
    })
}

pub fn save(path: &Path, folders: &[Folder]) -> Result<(), String> {
    let text = serde_json::to_string_pretty(folders).map_err(|e| e.to_string())?;
    library::write_atomic(path, &text)
}

pub fn add(folders: &mut Vec<Folder>, folder: PathBuf) -> Result<Folder, String> {
    let path = folder.to_string_lossy().into_owned();
    let name = crate::logs::project_name(&path);
    if name == "unknown" {
        return Err("Pick a folder, not a drive.".into());
    }
    if let Some(existing) = folders.iter().find(|f| f.path == path) {
        return Ok(existing.clone());
    }
    if folders.iter().any(|f| f.name == name) {
        return Err(format!("A project named {name} is already in the list."));
    }
    if folders.len() >= MAX_FOLDERS {
        return Err("The list is full. Remove a folder first.".into());
    }
    let added = Folder { name, path };
    folders.push(added.clone());
    Ok(added)
}

pub fn remove(folders: &mut Vec<Folder>, name: &str) -> bool {
    let before = folders.len();
    folders.retain(|f| f.name != name);
    folders.len() != before
}

fn valid_part(part: &str, allow_dot: bool) -> bool {
    !part.is_empty()
        && part.len() <= MAX_REPO_PART
        && !part.starts_with(['-', '.'])
        && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || (allow_dot && matches!(c, '.' | '_')))
}

pub fn parse_repo(input: &str) -> Result<(String, String), String> {
    let text = input.trim();
    let path = text.strip_prefix("https://github.com/").unwrap_or(text).trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/').ok_or("Write the repository as owner/name or paste its github.com address.")?;
    if !valid_part(owner, false) || !valid_part(repo, true) || repo.ends_with('.') {
        return Err("That doesn't look like a GitHub repository.".into());
    }
    Ok((format!("https://github.com/{owner}/{repo}.git"), repo.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repositories_are_accepted_in_three_spellings() {
        let want = ("https://github.com/acme/widget.git".to_string(), "widget".to_string());
        for input in ["acme/widget", "https://github.com/acme/widget", "https://github.com/acme/widget.git", " https://github.com/acme/widget/ "] {
            assert_eq!(parse_repo(input).unwrap(), want, "{input}");
        }
        assert_eq!(parse_repo("acme/my.repo_2").unwrap().1, "my.repo_2");
    }

    #[test]
    fn anything_else_is_refused() {
        for input in [
            "", "acme", "acme/", "/widget", "http://github.com/acme/widget", "https://gitlab.com/acme/widget", "git@github.com:acme/widget.git",
            "acme/widget/extra", "-oProxyCommand=x/widget", "acme/--upload-pack=x", "acme/..", "acme/.hidden", "ac me/widget", "acme/wid get",
            "acme/widget;rm", "acme/wid&get", "https://github.com/acme/widget?x=1", "file:///c:/repo", "acme/widget.", "ac_me/widget",
        ] {
            assert!(parse_repo(input).is_err(), "{input}");
        }
        assert!(parse_repo(&format!("acme/{}", "a".repeat(101))).is_err());
    }

    #[test]
    fn folders_are_unique_by_path_and_by_name() {
        let mut list = Vec::new();
        let first = add(&mut list, PathBuf::from("/work/api")).unwrap();
        assert_eq!(first.name, "api");
        assert_eq!(add(&mut list, PathBuf::from("/work/api")).unwrap(), first);
        assert!(add(&mut list, PathBuf::from("/other/api")).is_err());
        assert_eq!(list.len(), 1);
        assert!(remove(&mut list, "api"));
        assert!(!remove(&mut list, "api"));
    }

    #[test]
    fn the_list_has_a_limit() {
        let mut list = Vec::new();
        for i in 0..MAX_FOLDERS {
            add(&mut list, PathBuf::from(format!("/work/p{i}"))).unwrap();
        }
        assert!(add(&mut list, PathBuf::from("/work/extra")).is_err());
    }

    #[test]
    fn the_list_survives_a_save_and_a_damaged_file_is_set_aside() {
        let dir = std::env::temp_dir().join(format!("jharoka-folders-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("folders.json");
        let list = vec![Folder { name: "api".into(), path: "/work/api".into() }];
        save(&file, &list).unwrap();
        assert_eq!(load(&file), list);
        std::fs::write(&file, "{broken").unwrap();
        assert!(load(&file).is_empty());
        assert!(dir.join("folders.json.bad").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
