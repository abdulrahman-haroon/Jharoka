use crate::{actions, library};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(600);
const NPM_SCRIPTS: [&str; 4] = ["lint", "typecheck", "check", "test"];

#[derive(Clone, Debug, PartialEq)]
pub struct Check {
    pub id: String,
    pub command: String,
    hash: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Consent {
    pub hash: String,
    pub passed: bool,
}

type Saved = BTreeMap<String, BTreeMap<String, Consent>>;

fn check(id: &str, command: &str, body: &str) -> Check {
    let hash = Sha256::digest(format!("{command}\n{body}")).iter().map(|b| format!("{b:02x}")).collect();
    Check { id: id.to_string(), command: command.to_string(), hash }
}

pub fn discover(dir: &Path) -> Vec<Check> {
    let mut found = Vec::new();
    let package: serde_json::Value = std::fs::read_to_string(dir.join("package.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    for name in NPM_SCRIPTS {
        if let Some(body) = package["scripts"][name].as_str() {
            found.push(check(&format!("npm:{name}"), &format!("npm run {name}"), body));
        }
    }
    if dir.join("Cargo.toml").is_file() {
        found.push(check("cargo:test", "cargo test", ""));
    }
    if std::fs::read_dir(dir).into_iter().flatten().flatten().any(|e| e.path().extension().is_some_and(|x| x == "sln" || x == "slnx")) {
        found.push(check("dotnet:test", "dotnet test", ""));
    }
    if dir.join("pytest.ini").is_file() || std::fs::read_to_string(dir.join("pyproject.toml")).is_ok_and(|t| t.contains("[tool.pytest")) {
        found.push(check("python:pytest", "python -m pytest", ""));
    }
    found
}

fn load(store: &Path) -> Saved {
    std::fs::read_to_string(store.join("checks.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(store: &Path, saved: &Saved) -> Result<(), String> {
    std::fs::create_dir_all(store).map_err(|e| e.to_string())?;
    library::write_atomic(&store.join("checks.json"), &serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?)
}

pub fn approved(store: &Path, dir: &Path) -> Vec<(Check, bool)> {
    let saved = load(store);
    let Some(mine) = saved.get(dir.to_string_lossy().as_ref()) else { return Vec::new() };
    discover(dir).into_iter().filter_map(|c| mine.get(&c.id).filter(|k| k.hash == c.hash).map(|k| (c, k.passed))).collect()
}

pub fn approve(store: &Path, dir: &Path, ids: &[String]) -> Result<(), String> {
    let mut saved = load(store);
    let key = dir.to_string_lossy().into_owned();
    let before = saved.remove(&key).unwrap_or_default();
    let mine: BTreeMap<String, Consent> = discover(dir)
        .into_iter()
        .filter(|c| ids.contains(&c.id))
        .map(|c| {
            let passed = before.get(&c.id).is_some_and(|k| k.hash == c.hash && k.passed);
            (c.id, Consent { hash: c.hash, passed })
        })
        .collect();
    if !mine.is_empty() {
        saved.insert(key, mine);
    }
    save(store, &saved)
}

pub fn mark_passed(store: &Path, dir: &Path, id: &str) {
    let mut saved = load(store);
    if let Some(k) = saved.get_mut(dir.to_string_lossy().as_ref()).and_then(|m| m.get_mut(id)).filter(|k| !k.passed) {
        k.passed = true;
        let _ = save(store, &saved);
    }
}

pub fn run(dir: &Path, check: &Check) -> Result<(), String> {
    let mut words = check.command.split(' ');
    let program = words.next().unwrap_or("");
    let args: Vec<&str> = words.collect();
    match actions::run_check(program, &args, dir, TIMEOUT)? {
        (true, _) => Ok(()),
        (false, output) => Err(output),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_changed_script_needs_consent_again() {
        let dir = std::env::temp_dir().join(format!("jharoka-checks-{}", std::process::id()));
        let store = dir.join("store");
        std::fs::create_dir_all(&dir).unwrap();
        let write = |body: &str| std::fs::write(dir.join("package.json"), format!("{{\"scripts\":{{\"test\":\"{body}\",\"start\":\"x\"}}}}")).unwrap();
        write("node a.js");
        assert_eq!(discover(&dir).iter().map(|c| c.command.as_str()).collect::<Vec<_>>(), ["npm run test"]);
        assert!(approved(&store, &dir).is_empty());
        approve(&store, &dir, &["npm:test".into(), "npm:evil".into()]).unwrap();
        assert_eq!(approved(&store, &dir).len(), 1);
        mark_passed(&store, &dir, "npm:test");
        assert!(approved(&store, &dir)[0].1);
        write("node b.js");
        assert!(approved(&store, &dir).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
