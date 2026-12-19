use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

const MAX_PLUGINS: usize = 100;
const MAX_ENTRIES: usize = 300;
const MAX_FILE_BYTES: u64 = 256 * 1024;
const DESCRIPTION_CHARS: usize = 200;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Plugin {
    pub id: String,
    pub name: String,
    pub marketplace: String,
    pub version: String,
    pub description: String,
    pub enabled: bool,
    pub skills: usize,
    pub commands: usize,
    pub agents: usize,
    pub hooks: bool,
    pub mcp: bool,
}

fn read_json(path: &Path) -> Option<Value> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn count(dir: &Path, want_dirs: bool, ext: &str) -> usize {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .take(MAX_ENTRIES)
        .filter(|e| {
            let p = e.path();
            if want_dirs { p.join("SKILL.md").is_file() } else { p.extension().is_some_and(|x| x.eq_ignore_ascii_case(ext)) }
        })
        .count()
}

fn clean(text: &str) -> String {
    let cleaned: String = text.chars().filter(|c| !c.is_control()).collect();
    if cleaned.chars().count() <= DESCRIPTION_CHARS {
        return cleaned;
    }
    let cut: String = cleaned.chars().take(DESCRIPTION_CHARS).collect();
    format!("{}…", cut.trim_end())
}

fn inside(root: &Path, path: &Path) -> Option<PathBuf> {
    let root = root.canonicalize().ok()?;
    let path = path.canonicalize().ok()?;
    path.starts_with(&root).then_some(path)
}

/// The plugins Claude Code has installed, read-only, from its own bookkeeping files. A plugin's
/// folder is only opened when it sits inside Claude's plugins folder.
pub fn list(claude_dir: &Path) -> Vec<Plugin> {
    let plugins_dir = claude_dir.join("plugins");
    let Some(installed) = read_json(&plugins_dir.join("installed_plugins.json")) else { return Vec::new() };
    let enabled = read_json(&claude_dir.join("settings.json")).map(|s| s["enabledPlugins"].clone()).unwrap_or(Value::Null);
    let Some(map) = installed["plugins"].as_object() else { return Vec::new() };
    let mut out: Vec<Plugin> = map
        .iter()
        .take(MAX_PLUGINS)
        .map(|(id, entries)| {
            let entry = entries.as_array().and_then(|a| a.iter().find(|e| e["scope"] == "user").or_else(|| a.first())).cloned().unwrap_or(Value::Null);
            let (name, marketplace) = id.split_once('@').map_or((id.as_str(), ""), |(n, m)| (n, m));
            let folder = entry["installPath"].as_str().and_then(|p| inside(&plugins_dir, Path::new(p)));
            let manifest = folder.as_ref().and_then(|f| read_json(&f.join(".claude-plugin").join("plugin.json")).or_else(|| read_json(&f.join("plugin.json"))));
            let has = |sub: &str| folder.as_ref().is_some_and(|f| f.join(sub).is_file());
            let manifest_hooks = manifest.as_ref().is_some_and(|m| m["hooks"].as_array().is_some_and(|a| !a.is_empty()) || m["hooks"].is_object());
            Plugin {
                id: clean(id),
                name: clean(name),
                marketplace: clean(marketplace),
                version: clean(entry["version"].as_str().unwrap_or("")),
                description: clean(manifest.as_ref().and_then(|m| m["description"].as_str()).unwrap_or("")),
                enabled: enabled[id.as_str()] == true,
                skills: folder.as_ref().map_or(0, |f| count(&f.join("skills"), true, "")),
                commands: folder.as_ref().map_or(0, |f| count(&f.join("commands"), false, "md")),
                agents: folder.as_ref().map_or(0, |f| count(&f.join("agents"), false, "md")),
                hooks: manifest_hooks || has("hooks/hooks.json"),
                mcp: has(".mcp.json") || manifest.as_ref().is_some_and(|m| m["mcpServers"].is_object()),
            }
        })
        .collect();
    out.sort_by(|a, b| b.enabled.cmp(&a.enabled).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    out
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Available {
    pub id: String,
    pub name: String,
    pub marketplace: String,
    pub description: String,
    pub category: String,
    pub installed: bool,
}

const MAX_MARKETPLACES: usize = 20;
const MAX_AVAILABLE: usize = 600;

pub fn valid_id(id: &str) -> bool {
    let part = |s: &str| !s.is_empty() && s.len() <= 64 && s.starts_with(|c: char| c.is_ascii_alphanumeric()) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    id.split_once('@').is_some_and(|(name, marketplace)| part(name) && part(marketplace))
}

/// What Claude Code's marketplaces on this computer offer, read-only from the catalogs it has already
/// downloaded.
pub fn available(claude_dir: &Path) -> Vec<Available> {
    let root = claude_dir.join("plugins").join("marketplaces");
    let installed: std::collections::HashSet<String> = list(claude_dir).into_iter().map(|p| p.id).collect();
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&root).into_iter().flatten().flatten().take(MAX_MARKETPLACES) {
        let Some(catalog) = read_json(&entry.path().join(".claude-plugin").join("marketplace.json")) else { continue };
        let marketplace = catalog["name"].as_str().map(String::from).unwrap_or_else(|| entry.file_name().to_string_lossy().into_owned());
        for p in catalog["plugins"].as_array().into_iter().flatten() {
            let Some(name) = p["name"].as_str() else { continue };
            let id = format!("{name}@{marketplace}");
            if !valid_id(&id) || out.len() >= MAX_AVAILABLE {
                continue;
            }
            out.push(Available { installed: installed.contains(&id), id, name: clean(name), marketplace: clean(&marketplace), description: clean(p["description"].as_str().unwrap_or("")), category: clean(p["category"].as_str().unwrap_or("")) });
        }
    }
    out.sort_by(|a, b| a.installed.cmp(&b.installed).reverse().then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-plugins-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn installed_plugins_are_listed_with_what_they_add_and_whether_they_are_on() {
        let dir = sandbox("list");
        let one = dir.join("plugins").join("cache").join("m").join("one").join("1.0.0");
        std::fs::create_dir_all(one.join(".claude-plugin")).unwrap();
        std::fs::create_dir_all(one.join("skills").join("a")).unwrap();
        std::fs::create_dir_all(one.join("commands")).unwrap();
        std::fs::write(one.join("skills").join("a").join("SKILL.md"), "x").unwrap();
        std::fs::write(one.join("commands").join("go.md"), "x").unwrap();
        std::fs::write(one.join(".mcp.json"), "{}").unwrap();
        std::fs::write(one.join(".claude-plugin").join("plugin.json"), r#"{"name":"one","description":"Does one thing."}"#).unwrap();
        let installed = serde_json::json!({ "version": 2, "plugins": {
            "one@m": [{ "scope": "user", "installPath": one.to_string_lossy(), "version": "1.0.0" }],
            "two@m": [{ "scope": "user", "installPath": "C:/elsewhere/two", "version": "2" }]
        }});
        std::fs::write(dir.join("plugins").join("installed_plugins.json"), installed.to_string()).unwrap();
        std::fs::write(dir.join("settings.json"), r#"{"enabledPlugins":{"one@m":true,"two@m":false}}"#).unwrap();
        let found = list(&dir);
        assert_eq!(found.len(), 2);
        let one = &found[0];
        assert_eq!((one.name.as_str(), one.marketplace.as_str(), one.enabled, one.skills, one.commands, one.mcp), ("one", "m", true, 1, 1, true));
        assert_eq!(one.description, "Does one thing.");
        assert!(!found[1].enabled);
        assert_eq!((found[1].skills, found[1].commands), (0, 0));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_plugin_folder_outside_claudes_plugins_folder_is_never_opened() {
        let dir = sandbox("outside");
        let outside = sandbox("outside-target");
        std::fs::create_dir_all(outside.join("skills").join("s")).unwrap();
        std::fs::write(outside.join("skills").join("s").join("SKILL.md"), "x").unwrap();
        std::fs::create_dir_all(dir.join("plugins")).unwrap();
        let installed = serde_json::json!({ "plugins": { "evil@m": [{ "scope": "user", "installPath": outside.to_string_lossy(), "version": "1" }] }});
        std::fs::write(dir.join("plugins").join("installed_plugins.json"), installed.to_string()).unwrap();
        assert_eq!(list(&dir)[0].skills, 0);
        std::fs::remove_dir_all(dir).unwrap();
        std::fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn ids_are_plugin_at_marketplace_and_nothing_else() {
        assert!(valid_id("ponytail@ponytail"));
        assert!(valid_id("code-review@claude-plugins-official"));
        for bad in ["", "x", "@m", "p@", "p@m@n", "p m@x", "p;rm@m", "--flag@m", "p@../m", "p@m --scope project"] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn marketplace_catalogs_list_what_can_be_added_and_what_is_already_installed() {
        let dir = sandbox("catalog");
        let cat = dir.join("plugins").join("marketplaces").join("m").join(".claude-plugin");
        std::fs::create_dir_all(&cat).unwrap();
        std::fs::write(cat.join("marketplace.json"), r#"{"name":"m","plugins":[{"name":"one","description":"First","category":"dev"},{"name":"two","description":"Second"},{"name":"bad name","description":"x"}]}"#).unwrap();
        std::fs::create_dir_all(dir.join("plugins")).unwrap();
        std::fs::write(dir.join("plugins").join("installed_plugins.json"), r#"{"plugins":{"one@m":[{"scope":"user","installPath":"x","version":"1"}]}}"#).unwrap();
        let found = available(&dir);
        assert_eq!(found.iter().map(|a| (a.id.as_str(), a.installed)).collect::<Vec<_>>(), [("one@m", true), ("two@m", false)]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn nothing_installed_is_an_empty_list() {
        let dir = sandbox("none");
        assert!(list(&dir).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
