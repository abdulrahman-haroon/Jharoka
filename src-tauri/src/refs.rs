use crate::{assistant, blocking, folders, starter, write_atomic, AppState};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

pub const HEADER: &str = "\n\nReferenced projects (other repositories for this task):";
const MAX_PER_MESSAGE: usize = 8;
const MAX_FOLDERS: usize = 100;
const MAX_ROLES: usize = 300;
const MAX_ROLE: usize = 30;

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Store {
    pub folders: Vec<String>,
    pub roles: BTreeMap<String, String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub key: String,
    pub name: String,
    pub path: String,
    pub role: String,
    pub extra: bool,
}

fn file(state: &AppState) -> PathBuf {
    state.settings_path.with_file_name("references.json")
}

fn load(path: &Path) -> Store {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(path: &Path, store: &Store) -> Result<(), String> {
    write_atomic(path, &serde_json::to_string(store).map_err(|e| e.to_string())?)
}

fn same_folder(a: &str, b: &str) -> bool {
    a.trim_end_matches(['/', '\\']).eq_ignore_ascii_case(b.trim_end_matches(['/', '\\']))
}

pub fn entries(store: &Store, projects: &[(String, String)]) -> Vec<Entry> {
    let entry = |key: &str, name: String, path: &str, extra: bool| Entry { role: store.roles.get(key).cloned().unwrap_or_default(), key: key.to_string(), name, path: path.to_string(), extra };
    let mut out: Vec<Entry> = projects.iter().map(|(name, path)| entry(name, name.clone(), path, false)).collect();
    for path in &store.folders {
        if !projects.iter().any(|(_, p)| same_folder(p, path)) {
            out.push(entry(path, crate::logs::project_name(path), path, true));
        }
    }
    out
}

pub fn pick(all: &[Entry], current: &str, keys: &[String]) -> Result<Vec<Entry>, String> {
    if keys.len() > MAX_PER_MESSAGE {
        return Err(format!("At most {MAX_PER_MESSAGE} projects can be referenced at once."));
    }
    let mut out: Vec<Entry> = Vec::new();
    for key in keys {
        let found = all.iter().find(|e| e.key == *key).ok_or("A referenced project is no longer in your list.")?;
        if found.key != current && !out.contains(found) {
            out.push(found.clone());
        }
    }
    Ok(out)
}

pub fn block(picked: &[Entry]) -> String {
    if picked.is_empty() {
        return String::new();
    }
    picked.iter().fold(HEADER.to_string(), |text, e| {
        let role = if e.role.is_empty() { String::new() } else { format!(" ({})", e.role) };
        format!("{text}\n- {}{role}: {}", e.name, e.path)
    })
}

pub fn set_role(store: &mut Store, key: &str, role: &str) -> Result<(), String> {
    let role = role.trim();
    if key.is_empty() || role.chars().count() > MAX_ROLE || role.chars().any(char::is_control) {
        return Err(format!("A role can be up to {MAX_ROLE} characters."));
    }
    if role.is_empty() {
        store.roles.remove(key);
    } else if store.roles.len() >= MAX_ROLES && !store.roles.contains_key(key) {
        return Err("Too many roles are saved.".into());
    } else {
        store.roles.insert(key.into(), role.into());
    }
    Ok(())
}

fn all(state: &AppState) -> Vec<Entry> {
    let projects: Vec<(String, String)> = assistant::known_projects(state).into_iter().map(|p| (p.name, p.path)).collect();
    entries(&load(&file(state)), &projects)
}

#[derive(Default)]
pub struct Picked {
    pub keys: Vec<String>,
    pub roots: Vec<PathBuf>,
    pub block: String,
}

pub fn resolve(state: &AppState, current: &str, message: &str, keys: Option<Vec<String>>) -> Result<Picked, String> {
    let keys = keys.unwrap_or_default();
    if keys.is_empty() || message.trim_start().starts_with('/') {
        return Ok(Picked::default());
    }
    let mut picked = pick(&all(state), current, &keys)?;
    let mut roots = Vec::new();
    for entry in &mut picked {
        let dir = starter::existing_dir(&entry.path).map_err(|e| format!("{}: {e}", entry.name))?;
        entry.path = dir.to_string_lossy().into_owned();
        roots.push(dir.canonicalize().map_err(|e| e.to_string())?);
    }
    Ok(Picked { keys: picked.iter().map(|e| e.key.clone()).collect(), roots, block: block(&picked) })
}

#[tauri::command]
pub async fn reference_list(app: AppHandle) -> Result<Vec<Entry>, String> {
    blocking(app, |state| {
        let hidden = state.hidden.lock().map(|h| h.clone()).unwrap_or_default();
        Ok(all(state).into_iter().filter(|e| e.extra || !hidden.iter().any(|h| *h == e.name)).collect())
    })
    .await
}

#[tauri::command]
pub async fn reference_role(app: AppHandle, key: String, role: String) -> Result<(), String> {
    blocking(app, move |state| {
        if !all(state).iter().any(|e| e.key == key) {
            return Err("That project is no longer in your list.".into());
        }
        let path = file(state);
        let mut store = load(&path);
        set_role(&mut store, &key, &role)?;
        save(&path, &store)
    })
    .await
}

#[tauri::command]
pub async fn reference_add_folder(app: AppHandle) -> Result<Option<String>, String> {
    let handle = app.clone();
    blocking(app, move |state| {
        let Some(picked) = crate::pick_folder(&handle, "Choose a project to reference") else { return Ok(None) };
        let dir = starter::existing_dir(&picked.to_string_lossy())?;
        let text = dir.to_string_lossy().into_owned();
        if let Some(known) = all(state).into_iter().find(|e| same_folder(&e.path, &text)) {
            return Ok(Some(known.key));
        }
        let name = crate::logs::project_name(&text);
        if assistant::folder_of(state, &name).is_none() {
            return crate::remember_folder(state, dir).map(|f: folders::Folder| Some(f.name));
        }
        let path = file(state);
        let mut store = load(&path);
        if store.folders.len() >= MAX_FOLDERS {
            return Err("The list is full. Remove a folder first.".into());
        }
        store.folders.push(text.clone());
        save(&path, &store)?;
        Ok(Some(text))
    })
    .await
}

#[tauri::command]
pub async fn reference_forget(app: AppHandle, key: String) -> Result<(), String> {
    blocking(app, move |state| {
        let path = file(state);
        let mut store = load(&path);
        store.folders.retain(|f| *f != key);
        store.roles.remove(&key);
        save(&path, &store)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let mut s = Store { folders: vec![r"C:\work\clients\api".into(), r"C:\work\api".into()], ..Store::default() };
        set_role(&mut s, "Billing_BE", " Back end ").unwrap();
        s
    }

    fn projects() -> Vec<(String, String)> {
        vec![("Billing_BE".into(), r"C:\work\Billing_BE".into()), ("api".into(), r"C:\work\api".into())]
    }

    #[test]
    fn folders_that_share_a_name_are_listed_once_each() {
        let all = entries(&store(), &projects());
        let keys: Vec<&str> = all.iter().map(|e| e.key.as_str()).collect();
        assert_eq!(keys, ["Billing_BE", "api", r"C:\work\clients\api"]);
        assert_eq!((all[0].role.as_str(), all[2].name.as_str(), all[2].extra), ("Back end", "api", true));
    }

    #[test]
    fn the_prompt_names_each_path_and_role_and_never_the_open_project() {
        let all = entries(&store(), &projects());
        let picked = pick(&all, "api", &["Billing_BE".into(), "api".into(), "Billing_BE".into()]).unwrap();
        assert_eq!(block(&picked), format!("{HEADER}\n- Billing_BE (Back end): C:\\work\\Billing_BE"));
        assert!(block(&[]).is_empty());
        assert!(pick(&all, "api", &[r"C:\anywhere".into()]).is_err());
        assert!(pick(&all, "api", &vec!["Billing_BE".into(); 9]).is_err());
    }

    #[test]
    fn a_role_cannot_add_lines_to_the_prompt() {
        let mut s = Store::default();
        assert!(set_role(&mut s, "a", "x\ny").is_err() && set_role(&mut s, "a", &"r".repeat(31)).is_err() && set_role(&mut s, "", "x").is_err());
        set_role(&mut s, "a", "Admin").unwrap();
        set_role(&mut s, "a", "").unwrap();
        assert!(s.roles.is_empty());
    }
}
