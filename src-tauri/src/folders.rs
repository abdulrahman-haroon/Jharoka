use crate::library;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const MAX_FOLDERS: usize = 100;
const MAX_REPO_PART: usize = 100;
const MAX_ROOTS: usize = 25;
const MAX_DISCOVERED: usize = 2000;
const MAX_DEPTH: usize = 4;
const MAX_ENTRIES: usize = 50_000;
const SCAN_LIMIT: Duration = Duration::from_secs(15);
const FRESH_FOR: Duration = Duration::from_secs(600);
const SKIPPED_DIRS: [&str; 26] = [
    "node_modules", "target", "dist", "build", "vendor", "venv", ".venv", "__pycache__", "bin", "obj", "packages", "out", "coverage", "pods", "deriveddata",
    "windows", "program files", "program files (x86)", "programdata", "appdata", "$recycle.bin", "system volume information", "recovery", "onedrivetemp", "temp", "tmp",
];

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

pub fn load_roots(path: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        let _ = std::fs::rename(path, path.with_extension("json.bad"));
        Vec::new()
    })
}

pub fn save_roots(path: &Path, roots: &[String]) -> Result<(), String> {
    let text = serde_json::to_string_pretty(roots).map_err(|e| e.to_string())?;
    library::write_atomic(path, &text)
}

pub fn add_root(roots: &mut Vec<String>, root: PathBuf) -> Result<String, String> {
    let path = root.to_string_lossy().into_owned();
    if crate::logs::project_name(&path) == "unknown" {
        return Err("Pick a folder, not a whole drive.".into());
    }
    if roots.iter().any(|r| r.eq_ignore_ascii_case(&path)) {
        return Ok(path);
    }
    if roots.len() >= MAX_ROOTS {
        return Err("The list is full. Remove a folder first.".into());
    }
    roots.push(path.clone());
    Ok(path)
}

fn is_project(dir: &Path) -> bool {
    dir.join(".git").exists()
        || std::fs::read_dir(dir).is_ok_and(|entries| {
            entries.filter_map(Result::ok).any(|e| {
                let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                name.ends_with(".sln") || name.ends_with(".slnx")
            })
        })
}

fn is_link(entry: &std::fs::DirEntry) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if entry.metadata().is_ok_and(|m| m.file_attributes() & 0x400 != 0) {
            return true;
        }
    }
    entry.file_type().is_ok_and(|t| t.is_symlink())
}

fn child_dirs(dir: &Path, seen: &mut usize) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .inspect(|_| *seen += 1)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()) && !is_link(e))
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            !name.starts_with('.') && !SKIPPED_DIRS.contains(&name.as_str())
        })
        .map(|e| e.path())
        .collect();
    dirs.sort();
    dirs
}

pub fn discover(root: &Path) -> Vec<Folder> {
    let started = Instant::now();
    let mut seen = 0;
    let mut found = Vec::new();
    let mut queue: Vec<(PathBuf, usize)> = child_dirs(root, &mut seen).into_iter().map(|d| (d, 1)).collect();
    queue.reverse();
    while let Some((dir, depth)) = queue.pop() {
        if found.len() >= MAX_DISCOVERED || seen >= MAX_ENTRIES || started.elapsed() > SCAN_LIMIT {
            break;
        }
        if is_project(&dir) {
            let path = dir.to_string_lossy().into_owned();
            found.push(Folder { name: crate::logs::project_name(&path), path });
        } else if depth < MAX_DEPTH {
            queue.extend(child_dirs(&dir, &mut seen).into_iter().rev().map(|d| (d, depth + 1)));
        }
    }
    found
}

type Found = Option<(Vec<String>, Instant, Vec<Folder>)>;

fn found_cache() -> &'static Mutex<Found> {
    static CACHE: OnceLock<Mutex<Found>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn scan_all(roots: &[String]) -> Vec<Folder> {
    roots.iter().flat_map(|r| discover(Path::new(r))).collect()
}

pub fn found(roots: &[String]) -> Vec<Folder> {
    let cached = found_cache().lock().ok().and_then(|c| c.clone());
    match cached {
        Some((had, at, list)) if had == roots => {
            if at.elapsed() > FRESH_FOR {
                if let Ok(mut c) = found_cache().lock() {
                    if let Some(entry) = c.as_mut() {
                        entry.1 = Instant::now();
                    }
                }
                let roots = roots.to_vec();
                std::thread::spawn(move || refresh(roots));
            }
            list
        }
        _ => refresh(roots.to_vec()),
    }
}

fn refresh(roots: Vec<String>) -> Vec<Folder> {
    let list = scan_all(&roots);
    if let Ok(mut c) = found_cache().lock() {
        *c = Some((roots, Instant::now(), list.clone()));
    }
    list
}

pub fn forget_found() {
    if let Ok(mut c) = found_cache().lock() {
        *c = None;
    }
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

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-roots-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn repositories_are_found_two_levels_down_and_junk_is_skipped() {
        let root = scratch("discover");
        for repo in ["alpha", "group/beta", "group/deep/gamma", "a/b/c/d/toodeep", "node_modules/delta", ".hidden/epsilon", "Windows/sys"] {
            std::fs::create_dir_all(root.join(repo).join(".git")).unwrap();
        }
        std::fs::create_dir_all(root.join("plain").join("src")).unwrap();
        std::fs::write(root.join("worktree"), "x").unwrap();
        std::fs::create_dir_all(root.join("linked")).unwrap();
        std::fs::write(root.join("linked").join(".git"), "gitdir: ../elsewhere").unwrap();
        std::fs::create_dir_all(root.join("dotnet").join("app")).unwrap();
        std::fs::write(root.join("dotnet").join("app").join("App.sln"), "").unwrap();
        let names: Vec<String> = discover(&root).into_iter().map(|f| f.name).collect();
        for n in ["alpha", "beta", "gamma", "linked", "app"] {
            assert!(names.iter().any(|x| x == n), "{n}");
        }
        for n in ["toodeep", "delta", "epsilon", "sys"] {
            assert!(!names.iter().any(|x| x == n), "{n}");
        }
        assert!(discover(&root.join("missing")).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_is_not_followed() {
        let root = scratch("junction");
        let outside = scratch("junction-outside");
        std::fs::create_dir_all(outside.join("secret").join(".git")).unwrap();
        std::fs::create_dir_all(root.join("real").join(".git")).unwrap();
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(root.join("link")).arg(&outside).output().unwrap();
        assert!(made.status.success());
        let names: Vec<String> = discover(&root).into_iter().map(|f| f.name).collect();
        assert_eq!(names, ["real"]);
        std::fs::remove_dir(root.join("link")).unwrap();
        std::fs::remove_dir_all(root).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn roots_are_unique_limited_and_persist() {
        let mut roots = Vec::new();
        assert_eq!(add_root(&mut roots, PathBuf::from("/work")).unwrap(), "/work");
        add_root(&mut roots, PathBuf::from("/WORK")).unwrap();
        assert_eq!(roots.len(), 1);
        assert!(add_root(&mut roots, PathBuf::from("/")).is_err());
        for i in 0..MAX_ROOTS - 1 {
            add_root(&mut roots, PathBuf::from(format!("/r{i}"))).unwrap();
        }
        assert!(add_root(&mut roots, PathBuf::from("/one-too-many")).is_err());
        let dir = scratch("roots-file");
        let file = dir.join("roots.json");
        save_roots(&file, &roots).unwrap();
        assert_eq!(load_roots(&file), roots);
        std::fs::write(&file, "nope").unwrap();
        assert!(load_roots(&file).is_empty());
        assert!(dir.join("roots.json.bad").exists());
        std::fs::remove_dir_all(dir).unwrap();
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
