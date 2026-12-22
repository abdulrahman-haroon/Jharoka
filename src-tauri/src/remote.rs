use std::collections::HashSet;
use std::path::Path;

fn remote_session(text: &str) -> Option<(String, u32)> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    v["bridgeSessionId"].as_str().filter(|b| !b.is_empty())?;
    let id = v["sessionId"].as_str()?.to_string();
    let pid = u32::try_from(v["pid"].as_u64()?).ok()?;
    Some((id, pid))
}

/// Ids of the running Claude sessions that Claude Code itself has connected to Remote Control
/// (its own `sessions/<pid>.json` carries a bridge id). Only ids are read, never the bridge id.
pub fn connected(claude_dir: &Path, alive: impl Fn(u32) -> bool) -> HashSet<String> {
    let Ok(entries) = std::fs::read_dir(claude_dir.join("sessions")) else { return HashSet::new() };
    entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| std::fs::read_to_string(e.path()).ok())
        .filter_map(|t| remote_session(&t))
        .filter(|(_, pid)| alive(*pid))
        .map(|(id, _)| id)
        .collect()
}

/// A name for the phone's session list: letters, digits, spaces and a few marks, 40 characters.
pub fn phone_name(title: &str) -> String {
    let cleaned: String = title.chars().filter(|c| c.is_alphanumeric() || " ._-".contains(*c)).collect();
    let name: String = cleaned.trim().chars().take(40).collect();
    if name.is_empty() { "Jharoka chat".into() } else { name }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_sessions_with_a_bridge_count() {
        let on = r#"{"pid":10,"sessionId":"aaa","bridgeSessionId":"session_x","entrypoint":"claude-vscode"}"#;
        let off = r#"{"pid":11,"sessionId":"bbb","entrypoint":"claude-vscode"}"#;
        let empty = r#"{"pid":12,"sessionId":"ccc","bridgeSessionId":""}"#;
        assert_eq!(remote_session(on), Some(("aaa".into(), 10)));
        assert_eq!(remote_session(off), None);
        assert_eq!(remote_session(empty), None);
        assert_eq!(remote_session("not json"), None);
    }

    #[test]
    fn a_session_whose_process_has_ended_is_not_connected() {
        let dir = std::env::temp_dir().join(format!("jh-remote-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sessions")).unwrap();
        std::fs::write(dir.join("sessions").join("10.json"), r#"{"pid":10,"sessionId":"aaa","bridgeSessionId":"s"}"#).unwrap();
        std::fs::write(dir.join("sessions").join("11.json"), r#"{"pid":11,"sessionId":"bbb","bridgeSessionId":"s"}"#).unwrap();
        let got = connected(&dir, |pid| pid == 10);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(got, HashSet::from(["aaa".to_string()]));
    }

    #[test]
    fn the_phone_name_is_short_and_plain() {
        assert_eq!(phone_name("Fix \"login\" & <more>"), "Fix login  more");
        assert_eq!(phone_name("###"), "Jharoka chat");
        assert_eq!(phone_name(&"a".repeat(80)).len(), 40);
    }
}
