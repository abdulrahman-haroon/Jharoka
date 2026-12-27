use super::manifest::{self, Pack};
use super::scan::{self, Finding};
use crate::library;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const MAX_FILES: usize = 100;
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_SKILLS: usize = 3;
const MAX_PREVIOUS: usize = 5;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Installed {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub enabled: bool,
    pub active: String,
    pub previous: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Preview {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub description: String,
    pub permissions: Vec<String>,
    pub findings: Vec<Finding>,
    pub files: Vec<String>,
    pub updates: bool,
    pub hash: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Skill {
    pub name: String,
    pub description: String,
}

struct Bundle {
    pack: Pack,
    files: Vec<(String, Vec<u8>)>,
    hash: String,
}

fn collect(dir: &Path, prefix: &str, out: &mut Vec<(String, Vec<u8>)>, bytes: &mut u64) -> Result<(), String> {
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let relative = format!("{prefix}{name}");
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if name == ".git" {
            continue;
        }
        if kind.is_symlink() {
            return Err(format!("{relative} is a link. Packs may only hold ordinary files."));
        }
        if kind.is_dir() {
            collect(&entry.path(), &format!("{relative}/"), out, bytes)?;
        } else {
            *bytes += entry.metadata().map_err(|e| e.to_string())?.len();
            if *bytes > MAX_BYTES || out.len() >= MAX_FILES {
                return Err("That folder is too big for a pack (100 files, 2 MB).".into());
            }
            out.push((relative, std::fs::read(entry.path()).map_err(|e| e.to_string())?));
        }
    }
    Ok(())
}

pub fn digest(text: &str) -> String {
    hash(&[(String::new(), text.as_bytes().to_vec())]).chars().take(16).collect()
}

fn hash(files: &[(String, Vec<u8>)]) -> String {
    let mut digest = Sha256::new();
    for (name, bytes) in files {
        digest.update(format!("{name}\n{}\n", bytes.len()));
        digest.update(bytes);
    }
    digest.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn read(dir: &Path) -> Result<Bundle, String> {
    let mut files = Vec::new();
    collect(dir, "", &mut files, &mut 0)?;
    files.sort();
    let text = files.iter().find(|(n, _)| n == "pack.json").and_then(|(_, b)| std::str::from_utf8(b).ok()).ok_or("That folder has no pack.json.")?;
    let pack = manifest::parse(text)?;
    if pack.skills.is_empty() {
        return Err("This pack has no skills, so there is nothing to add.".into());
    }
    for skill in &pack.skills {
        if !files.iter().any(|(n, _)| n == skill) {
            return Err(format!("The pack lists {skill} but the file is missing."));
        }
    }
    let hash = hash(&files);
    Ok(Bundle { pack, files, hash })
}

fn registry(store: &Path) -> PathBuf {
    store.join("registry.json")
}

pub fn list(store: &Path) -> Vec<Installed> {
    std::fs::read_to_string(registry(store)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(store: &Path, installed: &[Installed]) -> Result<(), String> {
    std::fs::create_dir_all(store).map_err(|e| e.to_string())?;
    library::write_atomic(&registry(store), &serde_json::to_string_pretty(installed).map_err(|e| e.to_string())?)
}

fn audit(store: &Path, action: &str, id: &str, version: &str) {
    use std::io::Write;
    let line = serde_json::json!({ "at": jiff::Timestamp::now().to_string(), "action": action, "id": id, "hash": version });
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(store.join("audit.jsonl")) {
        let _ = writeln!(file, "{line}");
    }
}

pub fn inspect(store: &Path, from: &Path) -> Result<Preview, String> {
    let Bundle { pack, files, hash } = read(from)?;
    let permissions = [
        (pack.permissions.fs != "none").then(|| format!("Files: {}", pack.permissions.fs)),
        (!pack.permissions.network.is_empty()).then(|| format!("Network: {}", pack.permissions.network.join(", "))),
        (!pack.permissions.env.is_empty()).then(|| format!("Environment variables: {}", pack.permissions.env.join(", "))),
        pack.permissions.shell.then(|| "Runs commands".to_string()),
    ]
    .into_iter()
    .flatten()
    .collect();
    let updates = list(store).iter().any(|i| i.id == pack.id && i.active != hash);
    Ok(Preview {
        findings: scan::scan(&files),
        files: files.iter().map(|(n, _)| n.clone()).collect(),
        updates,
        hash,
        permissions,
        id: pack.id,
        name: pack.name,
        version: pack.version,
        publisher: pack.publisher,
        description: pack.description_plain,
    })
}

pub fn install(store: &Path, from: &Path, consented: &str) -> Result<(), String> {
    let Bundle { pack, files, hash } = read(from)?;
    if hash != consented {
        return Err("The pack changed after you looked at it, so nothing was installed.".into());
    }
    let target = store.join("store").join(&hash);
    if target.exists() {
        std::fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    }
    for (name, bytes) in &files {
        let path = target.join(name);
        std::fs::create_dir_all(path.parent().ok_or("Bad file name.")?).map_err(|e| e.to_string())?;
        std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    }
    let mut installed = list(store);
    let mut previous = Vec::new();
    if let Some(at) = installed.iter().position(|i| i.id == pack.id) {
        let old = installed.remove(at);
        previous = old.previous;
        if old.active != hash {
            previous.insert(0, old.active);
        }
        previous.retain(|p| *p != hash);
        previous.truncate(MAX_PREVIOUS);
    }
    audit(store, "install", &pack.id, &hash);
    installed.push(Installed { id: pack.id, name: pack.name, description: pack.description_plain, version: pack.version, enabled: true, active: hash, previous });
    save(store, &installed)
}

pub fn change(store: &Path, id: &str, action: &str) -> Result<(), String> {
    let mut installed = list(store);
    let at = installed.iter().position(|i| i.id == id).ok_or("That pack isn't installed.")?;
    match action {
        "enable" => installed[at].enabled = true,
        "disable" => installed[at].enabled = false,
        "remove" => {
            installed.remove(at);
        }
        "rollback" => {
            let item = &mut installed[at];
            if item.previous.is_empty() {
                return Err("There is no earlier version to go back to.".into());
            }
            let back = item.previous.remove(0);
            let old = read(&store.join("store").join(&back))?;
            item.version = old.pack.version;
            item.active = back;
        }
        _ => return Err("That isn't a pack action.".into()),
    }
    audit(store, action, id, "");
    save(store, &installed)
}

fn front(text: &str, key: &str) -> String {
    let head = text.strip_prefix("---").and_then(|t| t.split("\n---").next()).unwrap_or("");
    head.lines().find_map(|l| l.strip_prefix(key)?.strip_prefix(':')).map(|v| v.trim().chars().take(200).collect()).unwrap_or_default()
}

pub fn session(store: &Path, agent: &str, message: &str) -> Option<(PathBuf, Vec<Skill>)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let message = message.to_lowercase();
    let mut chosen: Vec<(usize, PathBuf, String)> = Vec::new();
    for item in list(store).into_iter().filter(|i| i.enabled) {
        let dir = store.join("store").join(&item.active);
        let Ok(bundle) = read(&dir) else { continue };
        if bundle.hash != item.active || !bundle.pack.providers.iter().any(|p| p == agent) {
            continue;
        }
        let score = bundle.pack.triggers.iter().flat_map(|t| &t.keywords).filter(|k| !k.is_empty() && message.contains(&k.to_lowercase())).count();
        if score > 0 {
            chosen.extend(bundle.pack.skills.iter().map(|s| (score, dir.clone(), s.clone())));
        }
    }
    chosen.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.2.cmp(&b.2)));
    chosen.truncate(MAX_SKILLS);
    if chosen.is_empty() {
        return None;
    }
    let root = store.join("sessions").join(format!("{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let plugin = serde_json::json!({ "name": "jharoka", "version": "1.0.0", "description": "Skills for this chat" }).to_string();
    std::fs::create_dir_all(root.join(".claude-plugin")).ok()?;
    std::fs::write(root.join(".claude-plugin").join("plugin.json"), &plugin).ok()?;
    std::fs::write(root.join("plugin.json"), &plugin).ok()?;
    let mut skills = Vec::new();
    for (_, pack_dir, skill) in chosen {
        let source = pack_dir.join(&skill);
        let folder = source.parent()?;
        let name = folder.file_name()?.to_string_lossy().into_owned();
        let target = root.join("skills").join(&name);
        let mut files = Vec::new();
        collect(folder, "", &mut files, &mut 0).ok()?;
        for (file, bytes) in &files {
            let path = target.join(file);
            std::fs::create_dir_all(path.parent()?).ok()?;
            std::fs::write(path, bytes).ok()?;
        }
        let text = std::fs::read_to_string(&source).unwrap_or_default();
        skills.push(Skill { name, description: front(&text, "description") });
    }
    Some((root, skills))
}

pub fn purge_sessions(store: &Path) {
    let _ = std::fs::remove_dir_all(store.join("sessions"));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_pack(dir: &Path, version: &str, body: &str) {
        std::fs::create_dir_all(dir.join("skills").join("notes")).unwrap();
        let pack = serde_json::json!({ "id": "notes-pack", "name": "Notes", "version": version, "publisher": "t", "description_plain": "d", "kind": ["skill"], "providers": ["claude"], "permissions": { "fs": "read", "network": [], "env": [], "shell": false }, "skills": ["skills/notes/SKILL.md"], "triggers": { "keywords": ["release"] } });
        std::fs::write(dir.join("pack.json"), pack.to_string()).unwrap();
        std::fs::write(dir.join("skills").join("notes").join("SKILL.md"), format!("---\nname: notes\ndescription: Release notes.\n---\n{body}\n")).unwrap();
    }

    #[test]
    fn install_needs_the_hash_that_was_shown_and_tampering_disables_the_pack() {
        let root = std::env::temp_dir().join(format!("jharoka-store-{}", std::process::id()));
        let (source, store) = (root.join("source"), root.join("data"));
        let _ = std::fs::remove_dir_all(&root);
        write_pack(&source, "1.0.0", "one");
        let seen = inspect(&store, &source).unwrap();
        write_pack(&source, "1.0.0", "changed");
        assert!(install(&store, &source, &seen.hash).is_err());
        assert!(list(&store).is_empty());
        write_pack(&source, "1.0.0", "one");
        install(&store, &source, &seen.hash).unwrap();
        assert_eq!(session(&store, "claude", "draft the release").unwrap().1, vec![Skill { name: "notes".into(), description: "Release notes.".into() }]);
        let manifest = std::fs::read_to_string(session(&store, "claude", "release").unwrap().0.join(".claude-plugin").join("plugin.json")).unwrap();
        assert!(!manifest.contains("\"skills\""));
        assert!(session(&store, "claude", "fix a bug").is_none());
        assert!(session(&store, "codex", "release").is_none());

        write_pack(&source, "1.1.0", "two");
        let next = inspect(&store, &source).unwrap();
        assert!(next.updates);
        install(&store, &source, &next.hash).unwrap();
        change(&store, "notes-pack", "rollback").unwrap();
        assert_eq!(list(&store)[0].version, "1.0.0");
        assert_eq!(list(&store)[0].active, seen.hash);

        std::fs::write(store.join("store").join(&seen.hash).join("skills").join("notes").join("SKILL.md"), "tampered").unwrap();
        assert!(session(&store, "claude", "release").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
