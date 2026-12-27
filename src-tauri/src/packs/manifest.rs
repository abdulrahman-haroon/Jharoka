use serde::Deserialize;

#[derive(Deserialize, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Stages {
    pub s: String,
    pub m: String,
    pub l: String,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Triggers {
    pub keywords: Vec<String>,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Permissions {
    pub fs: String,
    pub network: Vec<String>,
    pub env: Vec<String>,
    pub shell: bool,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct Pack {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub description_plain: String,
    pub kind: Vec<String>,
    pub providers: Vec<String>,
    pub permissions: Permissions,
    #[serde(default)]
    pub preamble: String,
    pub stages: Option<Stages>,
    #[serde(default)]
    pub skills: Vec<String>,
    pub triggers: Option<Triggers>,
}

fn valid_skill(path: &str) -> bool {
    path.strip_prefix("skills/").and_then(|p| p.strip_suffix("/SKILL.md")).is_some_and(valid_id)
}

pub fn valid_id(id: &str) -> bool {
    (2..=40).contains(&id.len()) && !id.starts_with('-') && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn valid_version(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

pub fn parse(json: &str) -> Result<Pack, String> {
    let pack: Pack = serde_json::from_str(json).map_err(|e| format!("Invalid pack: {e}"))?;
    let known = |list: &[String], allowed: &[&str]| !list.is_empty() && list.iter().all(|x| allowed.contains(&x.as_str()));
    let ok = valid_id(&pack.id)
        && valid_version(&pack.version)
        && pack.name.len() <= 60
        && pack.description_plain.len() <= 200
        && pack.preamble.len() <= 1200
        && known(&pack.kind, &["workflow", "quality", "skill", "mcp", "cli"])
        && known(&pack.providers, &["claude", "codex", "copilot"])
        && pack.skills.iter().all(|s| valid_skill(s))
        && ["none", "read", "project-write"].contains(&pack.permissions.fs.as_str());
    if ok { Ok(pack) } else { Err(format!("Invalid pack: {}", pack.id)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = include_str!("../../packs/core-workflow.json");

    #[test]
    fn built_in_packs_are_valid() {
        assert!(parse(GOOD).is_ok());
        assert!(parse(include_str!("../../packs/quality-gates.json")).is_ok());
    }

    #[test]
    fn bad_manifests_are_refused() {
        assert!(parse(&GOOD.replace("\"core-workflow\"", "\"../x\"")).is_err());
        assert!(parse(&GOOD.replace("\"1.0.0\"", "\"1.0\"")).is_err());
        assert!(parse(&GOOD.replace("\"kind\"", "\"extra\": 1, \"kind\"")).is_err());
        assert!(parse(&GOOD.replace("\"claude\", ", "\"other\", ")).is_err());
        assert!(parse(&GOOD.replace("\"kind\"", "\"skills\": [\"skills/../../x/SKILL.md\"], \"kind\"")).is_err());
    }
}
