use crate::images;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

pub const MAX_ENTRIES: usize = 500;
pub const MAX_FILE_BYTES: u64 = 512 * 1024;
pub const MAX_PREVIEW_BYTES: u64 = 3 * 1024 * 1024;
const BINARY_SNIFF: usize = 8_000;
const SECRET_SUFFIXES: [&str; 6] = [".pem", ".key", ".pfx", ".p12", ".kdbx", ".keystore"];
const SECRET_NAMES: [&str; 5] = ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", ".npmrc"];
const SAFE_ENV: [&str; 3] = [".env.example", ".env.sample", ".env.template"];

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub size: u64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Preview {
    pub media_type: &'static str,
    pub data: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct FileView {
    pub path: String,
    pub text: String,
    pub truncated: bool,
    pub binary: bool,
    pub image: Option<Preview>,
}

pub fn hidden(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower == ".git" {
        return true;
    }
    if lower.starts_with(".env") && !SAFE_ENV.contains(&lower.as_str()) {
        return true;
    }
    SECRET_NAMES.iter().any(|n| lower == *n) || SECRET_SUFFIXES.iter().any(|s| lower.ends_with(s))
}

pub fn resolve(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let rel = Path::new(relative);
    if relative.contains('\0') || rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err("That path isn't inside the project.".into());
    }
    if rel.components().any(|c| matches!(c, Component::Normal(n) if hidden(&n.to_string_lossy()))) {
        return Err("That file is hidden because it may hold secrets.".into());
    }
    let real = root.join(rel).canonicalize().map_err(|_| "That file or folder doesn't exist.".to_string())?;
    if !real.starts_with(root) {
        return Err("That path isn't inside the project.".into());
    }
    Ok(real)
}

pub fn list(root: &Path, relative: &str) -> Result<Vec<Entry>, String> {
    let dir = resolve(root, relative)?;
    if !dir.is_dir() {
        return Err("That isn't a folder.".into());
    }
    let mut entries: Vec<Entry> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if hidden(&name) {
                return None;
            }
            let meta = e.path().canonicalize().ok().filter(|p| p.starts_with(root)).and_then(|p| std::fs::metadata(p).ok())?;
            Some(Entry { name, dir: meta.is_dir(), size: if meta.is_dir() { 0 } else { meta.len() } })
        })
        .collect();
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    entries.truncate(MAX_ENTRIES);
    Ok(entries)
}

const SKIP_DIRS: [&str; 6] = ["node_modules", "target", "dist", "build", ".next", "__pycache__"];
const MAX_FOUND: usize = 100;
const MAX_VISITED: usize = 30_000;
const MAX_DEPTH: usize = 10;

#[derive(Serialize, Debug, PartialEq)]
pub struct Found {
    pub path: String,
    pub dir: bool,
}

/// Files and folders whose name contains every word of `query`, found anywhere under the project
/// (shallowest first). Hidden names, dependency folders and symlinks that leave the project are skipped.
pub fn find(root: &Path, query: &str) -> Vec<Found> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut queue = std::collections::VecDeque::from([(PathBuf::new(), 0usize)]);
    let mut visited = 0;
    while let Some((rel, depth)) = queue.pop_front() {
        let Ok(read) = std::fs::read_dir(root.join(&rel)) else { continue };
        for entry in read.filter_map(Result::ok) {
            let name = entry.file_name().to_string_lossy().into_owned();
            visited += 1;
            if hidden(&name) || visited > MAX_VISITED {
                continue;
            }
            let Some(meta) = entry.path().canonicalize().ok().filter(|p| p.starts_with(root)).and_then(|p| std::fs::metadata(p).ok()) else { continue };
            let path = rel.join(&name);
            let lower = name.to_lowercase();
            if words.iter().all(|w| lower.contains(w)) {
                found.push(Found { path: path.to_string_lossy().replace('\\', "/"), dir: meta.is_dir() });
                if found.len() >= MAX_FOUND {
                    return found;
                }
            }
            if meta.is_dir() && depth < MAX_DEPTH && !SKIP_DIRS.contains(&lower.as_str()) && !entry.file_type().is_ok_and(|t| t.is_symlink()) {
                queue.push_back((path, depth + 1));
            }
        }
    }
    found
}

const MAX_MATCHES: usize = 500;
const MAX_LINE_CHARS: usize = 200;

#[derive(Serialize, Debug, PartialEq)]
pub struct Match {
    pub path: String,
    pub line: usize,
    pub text: String,
}

#[derive(Serialize, Debug, Default)]
pub struct Search {
    pub hits: Vec<Match>,
    pub capped: bool,
}

pub fn search(root: &Path, query: &str) -> Search {
    let needle = query.to_lowercase();
    let mut out = Search::default();
    if needle.trim().chars().count() < 2 {
        return out;
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
    let mut queue = std::collections::VecDeque::from([(PathBuf::new(), 0usize)]);
    let mut visited = 0;
    while let Some((rel, depth)) = queue.pop_front() {
        let Ok(read) = std::fs::read_dir(root.join(&rel)) else { continue };
        for entry in read.filter_map(Result::ok) {
            let name = entry.file_name().to_string_lossy().into_owned();
            visited += 1;
            if visited > MAX_VISITED || std::time::Instant::now() > deadline {
                out.capped = true;
                return out;
            }
            if hidden(&name) || entry.file_type().is_ok_and(|t| t.is_symlink()) {
                continue;
            }
            let Some(real) = entry.path().canonicalize().ok().filter(|p| p.starts_with(root)) else { continue };
            let Ok(meta) = std::fs::metadata(&real) else { continue };
            let path = rel.join(&name);
            if meta.is_dir() {
                if depth < MAX_DEPTH && !SKIP_DIRS.contains(&name.to_lowercase().as_str()) {
                    queue.push_back((path, depth + 1));
                }
                continue;
            }
            if meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(&real) else { continue };
            if text.contains('\0') {
                continue;
            }
            for (i, line) in text.lines().enumerate().filter(|(_, l)| l.to_lowercase().contains(&needle)) {
                if out.hits.len() >= MAX_MATCHES {
                    out.capped = true;
                    return out;
                }
                out.hits.push(Match { path: path.to_string_lossy().replace('\\', "/"), line: i + 1, text: line.trim().chars().take(MAX_LINE_CHARS).collect() });
            }
        }
    }
    out
}

pub fn read(root: &Path, relative: &str) -> Result<FileView, String> {
    let file = resolve(root, relative)?;
    let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("That isn't a file.".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&file).map_err(|e| e.to_string())?.take(MAX_PREVIEW_BYTES).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if meta.len() <= MAX_PREVIEW_BYTES
        && let Some(media_type) = images::media_type(&bytes)
    {
        return Ok(FileView { path: relative.to_string(), text: String::new(), truncated: false, binary: true, image: Some(Preview { media_type, data: STANDARD.encode(&bytes) }) });
    }
    bytes.truncate(MAX_FILE_BYTES as usize);
    let binary = bytes.iter().take(BINARY_SNIFF).any(|b| *b == 0);
    let text = if binary { String::new() } else { String::from_utf8_lossy(&bytes).into_owned() };
    Ok(FileView { path: relative.to_string(), text, truncated: meta.len() > MAX_FILE_BYTES, binary, image: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(name: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("jharoka-browse-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("project");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        std::fs::write(root.join("README.md"), "# Hello\n").unwrap();
        std::fs::write(root.join("src").join("main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(root.join(".env"), "SECRET=1").unwrap();
        std::fs::write(root.join(".env.example"), "SECRET=").unwrap();
        std::fs::write(root.join("server.key"), "x").unwrap();
        std::fs::write(root.join("logo.bin"), [0u8, 1, 2, 3]).unwrap();
        std::fs::write(base.join("outside").join("passwd"), "root").unwrap();
        let canonical = root.canonicalize().unwrap();
        (base, canonical)
    }

    #[test]
    fn find_matches_names_anywhere_and_skips_secrets_and_dependencies() {
        let (_, root) = project("find");
        std::fs::create_dir_all(root.join("node_modules").join("main-dep")).unwrap();
        std::fs::write(root.join("src").join("Main_Helper.rs"), "x").unwrap();
        std::fs::write(root.join(".env.local"), "x").unwrap();
        let root = root.canonicalize().unwrap();
        let paths = |q: &str| {
            let mut p = find(&root, q).into_iter().map(|f| f.path).collect::<Vec<_>>();
            p.sort();
            p
        };
        assert_eq!(paths("main"), ["src/Main_Helper.rs", "src/main.rs"]);
        assert_eq!(paths("MAIN helper"), ["src/Main_Helper.rs"]);
        assert_eq!((paths("env"), paths("dep"), paths("  ")), (vec![".env.example".to_string()], Vec::new(), Vec::new()));
        assert_eq!(paths("src"), ["src"]);
    }

    #[test]
    fn search_finds_lines_and_never_looks_inside_secrets() {
        let (base, root) = project("search");
        assert_eq!(search(&root, "FN MAIN").hits, [Match { path: "src/main.rs".into(), line: 1, text: "fn main() {}".into() }]);
        assert!(search(&root, "SECRET=1").hits.is_empty());
        assert!(search(&root, "a").hits.is_empty());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn listing_shows_folders_first_and_hides_secrets() {
        let (base, root) = project("list");
        let names: Vec<(String, bool)> = list(&root, "").unwrap().into_iter().map(|e| (e.name, e.dir)).collect();
        assert_eq!(names, [("src".into(), true), (".env.example".into(), false), ("logo.bin".into(), false), ("README.md".into(), false)]);
        assert_eq!(list(&root, "src").unwrap()[0].name, "main.rs");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn reading_returns_text_and_marks_binary_files() {
        let (base, root) = project("read");
        assert_eq!(read(&root, "README.md").unwrap(), FileView { path: "README.md".into(), text: "# Hello\n".into(), truncated: false, binary: false, image: None });
        let bin = read(&root, "logo.bin").unwrap();
        assert!(bin.binary && bin.text.is_empty());
        assert!(read(&root, "src").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn pictures_come_back_as_a_preview_and_other_binaries_do_not() {
        let (base, root) = project("image");
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        png.extend_from_slice(&[0; 32]);
        std::fs::write(root.join("shot.png"), &png).unwrap();
        let view = read(&root, "shot.png").unwrap();
        let preview = view.image.expect("preview");
        assert_eq!((preview.media_type, view.binary, view.text.as_str()), ("image/png", true, ""));
        assert_eq!(STANDARD.decode(preview.data).unwrap(), png);
        png.resize(MAX_PREVIEW_BYTES as usize + 1, 0);
        std::fs::write(root.join("huge.png"), &png).unwrap();
        let huge = read(&root, "huge.png").unwrap();
        assert!(huge.image.is_none() && huge.binary);
        assert!(read(&root, "logo.bin").unwrap().image.is_none());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn big_files_are_cut_and_flagged() {
        let (base, root) = project("big");
        std::fs::write(root.join("big.txt"), "a".repeat(MAX_FILE_BYTES as usize + 10)).unwrap();
        let view = read(&root, "big.txt").unwrap();
        assert!(view.truncated);
        assert_eq!(view.text.len() as u64, MAX_FILE_BYTES);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn paths_cannot_leave_the_project() {
        let (base, root) = project("escape");
        for path in ["../outside/passwd", "src/../../outside/passwd", "/etc/passwd", "C:\\Windows\\win.ini", "..", "src/..", "a\0b"] {
            assert!(read(&root, path).is_err(), "{path}");
            assert!(list(&root, path).is_err(), "{path}");
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn secrets_and_git_internals_are_never_read() {
        let (base, root) = project("secret");
        for path in [".env", "server.key", ".git/config", ".GIT/config", ".ENV"] {
            assert!(read(&root, path).is_err(), "{path}");
        }
        assert!(read(&root, ".env.example").is_ok());
        for name in ["id_rsa", "ID_ED25519", "cert.PEM", "store.pfx", ".env.local", ".npmrc"] {
            assert!(hidden(name), "{name}");
        }
        for name in ["README.md", "env.rs", "keyboard.rs", ".gitignore", ".env.example"] {
            assert!(!hidden(name), "{name}");
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_project_is_refused() {
        let (base, root) = project("link");
        std::os::unix::fs::symlink(base.join("outside"), root.join("escape")).unwrap();
        assert!(read(&root, "escape/passwd").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_missing_file_is_a_plain_error() {
        let (base, root) = project("missing");
        assert!(read(&root, "nope.txt").unwrap_err().contains("doesn't exist"));
        std::fs::remove_dir_all(base).unwrap();
    }
}
