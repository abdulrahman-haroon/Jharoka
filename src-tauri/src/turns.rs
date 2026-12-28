use jiff::Timestamp;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub at: Timestamp,
    pub text: String,
    pub version: String,
    pub check: Option<Check>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Check {
    pub label: String,
    pub passed: Option<bool>,
    pub stale: bool,
}

const CHECKS: &[&str] = &[
    "cargo test", "cargo build", "cargo check", "cargo clippy", "cargo nextest",
    "npm test", "npm run build", "npm run test", "npm run lint", "npm run typecheck", "npm run check",
    "pnpm test", "pnpm build", "pnpm lint", "pnpm run build", "pnpm run test",
    "yarn test", "yarn build", "yarn lint",
    "bun test", "bun run build", "bun run test",
    "npx tsc", "npx vitest", "npx jest", "npx eslint", "npx playwright test",
    "tsc", "vitest", "jest", "pytest", "python -m pytest", "ruff check", "mypy",
    "go test", "go build", "go vet",
    "dotnet test", "dotnet build",
    "mvn test", "mvn verify", "mvn package", "gradle test", "gradle build", "./gradlew test", "./gradlew build",
    "make test", "make check", "make build",
    "swift test", "swift build", "flutter test", "rspec", "phpunit",
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum After {
    Nothing,
    Chained,
    Hidden,
}

pub fn check_command(command: &str) -> Option<(String, After)> {
    let mut found = None;
    for segment in command.split(['\n', ';']).flat_map(|s| s.split("&&")) {
        let mut words = segment.split_whitespace().skip_while(|w| w.contains('=') && !w.starts_with('-'));
        let mut head = String::new();
        for word in words.by_ref().take(4) {
            if !head.is_empty() {
                head.push(' ');
            }
            head.push_str(word);
            if CHECKS.contains(&head.as_str()) {
                found = Some(head.clone());
            }
        }
    }
    let label = found?;
    let after = command[command.rfind(label.as_str()).unwrap_or(0)..].trim_end();
    let hidden = after.contains(['|', ';', '\n']) || (after.ends_with('&') && !after.ends_with("&&"));
    let after = if hidden {
        After::Hidden
    } else if after.contains("&&") {
        After::Chained
    } else {
        After::Nothing
    };
    Some((label, after))
}

pub fn outcome(failed: bool, after: After) -> Option<bool> {
    match (failed, after) {
        (true, After::Nothing) => Some(false),
        (false, After::Nothing | After::Chained) => Some(true),
        _ => None,
    }
}

pub fn shell_command(value: &serde_json::Value) -> Option<String> {
    if let Some(s) = value.as_str() {
        return Some(s.to_string());
    }
    let parts: Vec<&str> = value.as_array()?.iter().filter_map(|p| p.as_str()).collect();
    match parts.as_slice() {
        [shell, .., last] if ["bash", "sh", "zsh", "pwsh", "powershell", "cmd"].iter().any(|s| shell.to_ascii_lowercase().trim_end_matches(".exe").ends_with(s)) => Some(last.to_string()),
        [] => None,
        _ => Some(parts.join(" ")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_last_check_and_knows_when_its_result_is_hidden() {
        let found = |c: &str| check_command(c).map(|(l, a)| format!("{l}{}", match a { After::Nothing => "", After::Chained => " +", After::Hidden => " ?" }));
        assert_eq!(found("cd app && npm run build"), Some("npm run build".into()));
        assert_eq!(found("cargo build && cargo test --quiet"), Some("cargo test".into()));
        assert_eq!(found("CI=1 npx playwright test e2e"), Some("npx playwright test".into()));
        assert_eq!(found("npm test 2>&1 | tail -20"), Some("npm test ?".into()));
        assert_eq!(found("pytest -q; echo done"), Some("pytest ?".into()));
        assert_eq!(found("git status"), None);
        assert_eq!(found("echo run npm test later"), None);
        assert_eq!(found("npx tsc && echo ok"), Some("npx tsc +".into()));
        assert_eq!(found("npm run build\nnode e2e.mjs"), Some("npm run build ?".into()));
        assert_eq!(outcome(false, After::Hidden), None);
        assert_eq!(outcome(false, After::Chained), Some(true));
        assert_eq!(outcome(true, After::Chained), None);
        assert_eq!(outcome(true, After::Hidden), None);
        assert_eq!(outcome(true, After::Nothing), Some(false));
        assert_eq!(shell_command(&serde_json::json!(["bash", "-lc", "cargo test"])), Some("cargo test".into()));
        assert_eq!(shell_command(&serde_json::json!(["git", "status"])), Some("git status".into()));
    }
}
