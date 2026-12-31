use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, PartialEq)]
pub enum Verdict {
    Allow,
    Ask,
    Question,
}

const EDIT_TOOLS: [&str; 4] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];
const GUARDED_DIRS: [&str; 2] = [".git", ".claude"];

pub fn decide(tool: &str, input: &Value, root: &Path) -> Verdict {
    if tool == "AskUserQuestion" {
        return Verdict::Question;
    }
    if EDIT_TOOLS.contains(&tool) && edit_target(input).is_some_and(|target| inside_project(root, target)) {
        return Verdict::Allow;
    }
    Verdict::Ask
}

pub fn reads_reference(tool: &str, input: &Value, roots: &[PathBuf]) -> bool {
    let key = match tool {
        "Read" => "file_path",
        "Glob" | "Grep" => "path",
        _ => return false,
    };
    let climbs = |p: &Path| p.components().any(|c| c == std::path::Component::ParentDir);
    let Some(target) = input[key].as_str().map(Path::new).filter(|t| t.is_absolute() && !climbs(t)) else { return false };
    let pattern = input["pattern"].as_str().unwrap_or_default();
    if tool == "Glob" && (climbs(Path::new(pattern)) || Path::new(pattern).has_root() || pattern.contains(':')) {
        return false;
    }
    let Some(real) = resolve(target) else { return false };
    roots.iter().any(|root| real.strip_prefix(root).is_ok_and(|rest| !rest.components().any(|c| crate::browse::hidden(&c.as_os_str().to_string_lossy()))))
}

pub fn edit_target(input: &Value) -> Option<&str> {
    input["file_path"].as_str().or_else(|| input["notebook_path"].as_str())
}

pub fn inside_project(root: &Path, target: &str) -> bool {
    let target = Path::new(target);
    let absolute = if target.is_absolute() { target.to_path_buf() } else { root.join(target) };
    let Some(resolved) = resolve(&absolute) else { return false };
    let Ok(relative) = resolved.strip_prefix(root) else { return false };
    !relative.as_os_str().is_empty()
        && !relative.components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        GUARDED_DIRS.iter().any(|g| name.trim_end_matches(['.', ' ']).eq_ignore_ascii_case(g))
    })
}

fn resolve(path: &Path) -> Option<PathBuf> {
    let mut existing = path;
    let mut tail = Vec::new();
    loop {
        if let Ok(real) = existing.canonicalize() {
            return Some(tail.iter().rev().fold(real, |acc, name| acc.join(name)));
        }
        tail.push(existing.file_name()?);
        existing = existing.parent()?;
    }
}

const DELETING: [&str; 10] = ["rm", "rmdir", "rd", "del", "erase", "unlink", "shred", "remove-item", "ri", "format"];
const SHELLS: [&str; 7] = ["bash", "sh", "zsh", "pwsh", "powershell", "cmd", "eval"];
const PREFIXES: [&str; 8] = ["sudo", "xargs", "time", "command", "exec", "nohup", "env", "nice"];

/// The commands of a shell line, one list of lowercase words each. Heredoc bodies and quoted text are
/// data (a script being written, a message) and are left out, except after a shell that would run
/// them (`bash -c "..."`).
fn without_heredocs(command: &str) -> String {
    let mut kept = String::new();
    let mut end: Option<String> = None;
    for line in command.lines() {
        if let Some(delim) = &end {
            if line.trim() == delim {
                end = None;
            }
            continue;
        }
        kept.push_str(line);
        kept.push('\n');
        if let Some(i) = line.find("<<") {
            let rest = line[i + 2..].trim_start_matches('-').trim_start();
            let delim: String = rest.trim_start_matches(['\'', '"']).chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            if !delim.is_empty() {
                end = Some(delim);
            }
        }
    }
    kept
}

fn segments(command: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let (mut text, mut quoted, mut quote) = (String::new(), String::new(), None::<char>);
    let flush = |text: &mut String, quoted: &mut String, out: &mut Vec<Vec<String>>| {
        let mut words: Vec<String> = text.split_whitespace().map(|w| w.trim_matches(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | '\\' | '=' | ':' | '+'))).to_ascii_lowercase()).filter(|w| !w.is_empty()).collect();
        while words.first().is_some_and(|w| w.contains('=') || PREFIXES.contains(&w.as_str())) {
            words.remove(0);
        }
        if let Some(head) = words.first_mut() {
            *head = head.rsplit(['/', '\\']).next().unwrap_or("").trim_end_matches(".exe").to_string();
            if SHELLS.contains(&head.as_str()) {
                words.extend(quoted.to_ascii_lowercase().split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).filter(|w| !w.is_empty()).map(String::from));
            }
            out.push(std::mem::take(&mut words));
        }
        text.clear();
        quoted.clear();
    };
    for c in without_heredocs(command).chars() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => quoted.push(c),
            None if c == '\'' || c == '"' => quote = Some(c),
            None if matches!(c, ';' | '|' | '&' | '\n' | '(' | ')' | '`') => flush(&mut text, &mut quoted, &mut out),
            None => text.push(c),
        }
    }
    flush(&mut text, &mut quoted, &mut out);
    out
}

fn deleting(words: &[String]) -> bool {
    let has = |w: &str| words.iter().any(|x| x == w);
    words.first().is_some_and(|h| DELETING.contains(&h.as_str())) || words.iter().skip(1).any(|w| DELETING.contains(&w.as_str())) && words.first().is_some_and(|h| SHELLS.contains(&h.as_str()))
        || (has("find") && has("-delete"))
        || (has("git") && has("clean"))
        || (has("git") && has("reset") && has("--hard"))
}

fn pushing(words: &[String]) -> bool {
    let has = |w: &str| words.iter().any(|x| x == w);
    words.first().is_some_and(|h| h == "git" || SHELLS.contains(&h.as_str())) && has("git") && has("push")
}

pub fn looks_destructive(command: &str) -> bool {
    segments(command).iter().any(|w| deleting(w) || pushing(w))
}

pub fn blocks_allow_all(command: &str) -> bool {
    segments(command).iter().any(|w| pushing(w) && w.iter().any(|t| t.starts_with("--force") || t == "-f" || t == "--delete" || t.starts_with(':') || t.starts_with('+')))
}

pub fn deletes_outside(command: &str, root: &Path) -> bool {
    segments(command).iter().any(|w| deleting(w)) && leaves_project(command, root)
}

fn arguments(command: &str) -> Vec<Vec<String>> {
    let (mut out, mut words, mut word, mut quote) = (Vec::new(), Vec::new(), String::new(), None::<char>);
    for c in without_heredocs(command).chars().chain(['\n']) {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => word.push(c),
            None if c == '\'' || c == '"' => quote = Some(c),
            None if c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')' | '`') => {
                if !word.is_empty() {
                    words.push(std::mem::take(&mut word));
                }
                if c != ' ' && c != '\t' && !words.is_empty() {
                    out.push(std::mem::take(&mut words));
                }
            }
            None => word.push(c),
        }
    }
    out
}

fn leaves_project(command: &str, root: &Path) -> bool {
    arguments(command).iter().any(|words| {
        let lower: Vec<String> = words.iter().map(|w| w.to_ascii_lowercase()).collect();
        let head = lower.iter().find(|w| !w.contains('=') && !PREFIXES.contains(&w.as_str())).map(String::as_str).unwrap_or("");
        let head = head.rsplit(['/', '\\']).next().unwrap_or("").trim_end_matches(".exe");
        if SHELLS.contains(&head) {
            return words.iter().any(|w| w.contains(' ') && leaves_project(w, root));
        }
        let moves = matches!(head, "cd" | "pushd" | "set-location");
        if !moves && !deleting(&segments(&words.join(" ")).concat()) {
            return false;
        }
        words.iter().skip(1).any(|w| {
            if w.starts_with('-') || w.contains(['<', '>']) || matches!(w.as_str(), "/s" | "/q" | "/f") {
                return false;
            }
            if w.starts_with('~') || w.contains(['$', '%']) {
                return true;
            }
            let path = match w.as_bytes() {
                [b'/', drive, b'/', ..] if cfg!(windows) && drive.is_ascii_alphabetic() => format!("{}:{}", *drive as char, &w[2..]),
                _ => w.clone(),
            };
            let is_root = root.join(&path).canonicalize().is_ok_and(|p| p == root);
            !(inside_project(root, &path) || is_root && (moves || head == "find"))
        })
    })
}

/// Whether a spoken "allow" may approve this command. Stricter than the click: nothing that
/// deletes, pushes, downloads, encodes, edits the registry or touches processes and services.
pub fn safe_for_voice(command: &str) -> bool {
    const RISKY: [&str; 24] = [
        "curl", "wget", "iwr", "irm", "invoke-webrequest", "invoke-restmethod", "invoke-expression", "iex", "certutil", "bitsadmin", "reg", "regedit", "schtasks", "sc", "net", "netsh", "setx", "taskkill", "kill", "stop-process", "powershell", "pwsh", "cmd", "sudo",
    ];
    if looks_destructive(command) || command.contains('|') && command.to_ascii_lowercase().contains("sh") {
        return false;
    }
    let lower = command.to_ascii_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).map(|w| w.trim_matches('-')).filter(|w| !w.is_empty()).collect();
    !words.iter().any(|w| RISKY.contains(w) || w.contains("encodedcommand") || *w == "enc" || w.contains("base64"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn words_inside_a_script_being_written_or_a_message_are_not_commands() {
        let script = "cd /repo && cat > \"$TEMP/fix.py\" <<'EOF'\nimport os\ndef f(x):\n    del x\n    return 'a {}'.format(1)\nEOF\npython \"$TEMP/fix.py\"";
        assert!(!looks_destructive(script) && !blocks_allow_all(script));
        assert!(!blocks_allow_all("echo \"rm -rf is dangerous\" > notes.txt"));
        assert!(!blocks_allow_all("python - <<'EOF'\nopen('a','w').write('rm -rf x')\nEOF"));
    }

    #[test]
    fn real_deleting_is_still_caught_anywhere_in_the_line() {
        for bad in ["rm -rf build", "cd x && rm -rf y", "ls | xargs rm", "sudo rm -r /tmp/x", "find . -name '*.o' -delete", "bash -c \"rm -rf y\"", "pwsh -Command \"Remove-Item -Recurse x\"", "git clean -fd", "cd a; git reset --hard HEAD~1", "echo hi\ndel /s file.txt"] {
            assert!(looks_destructive(bad), "{bad}");
        }
        assert!(looks_destructive("git push origin main"));
    }

    use super::*;
    use serde_json::json;

    struct Sandbox(PathBuf);

    impl Sandbox {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("jharoka-policy-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join("project").join("src")).unwrap();
            std::fs::create_dir_all(dir.join("project").join(".git")).unwrap();
            std::fs::create_dir_all(dir.join("outside")).unwrap();
            Sandbox(dir)
        }

        fn root(&self) -> PathBuf {
            self.0.join("project").canonicalize().unwrap()
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn edit(path: &Path) -> Value {
        json!({ "file_path": path.to_string_lossy() })
    }

    #[test]
    fn allow_all_only_stops_for_forced_pushes() {
        for ok in ["git push origin main", "rm -rf build", "rm -rf ../outside", "rm -rf ~/x", "git -C .. clean -fd", "Remove-Item -Recurse src"] {
            assert!(!blocks_allow_all(ok), "{ok}");
        }
        for stop in ["git push --force origin main", "git push -f", "git push origin --delete old", "git push origin :old", "git push origin +main", "bash -c \"git push -f\""] {
            assert!(blocks_allow_all(stop), "{stop}");
        }
    }

    #[test]
    fn deletes_that_leave_the_project_are_still_marked() {
        let sb = Sandbox::new("marked");
        let root = sb.root();
        let here = root.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/");
        let cd = format!("cd \"{here}\" && rm -rf build");
        for inside in ["rm -rf build", cd.as_str(), "git clean -fd", "find . -name '*.o' -delete"] {
            assert!(!deletes_outside(inside, &root), "{inside}");
        }
        for outside in ["rm -rf ../outside", "cd .. && rm -rf outside", "rm -rf ~/x", "rm -rf .git", "bash -c \"rm -rf ../outside\""] {
            assert!(deletes_outside(outside, &root), "{outside}");
        }
    }

    #[test]
    fn edits_inside_the_project_are_allowed() {
        let sb = Sandbox::new("inside");
        let root = sb.root();
        assert_eq!(decide("Edit", &edit(&root.join("src").join("a.rs")), &root), Verdict::Allow);
        assert_eq!(decide("Write", &edit(&root.join("src").join("new").join("deep.rs")), &root), Verdict::Allow);
        assert_eq!(decide("NotebookEdit", &json!({ "notebook_path": root.join("n.ipynb").to_string_lossy() }), &root), Verdict::Allow);
    }

    #[test]
    fn relative_paths_resolve_against_the_project() {
        let sb = Sandbox::new("relative");
        let root = sb.root();
        assert_eq!(decide("Write", &json!({ "file_path": "src/x.rs" }), &root), Verdict::Allow);
        assert_eq!(decide("Write", &json!({ "file_path": "../outside/x.rs" }), &root), Verdict::Ask);
    }

    #[test]
    fn edits_outside_the_project_ask() {
        let sb = Sandbox::new("outside");
        let root = sb.root();
        let outside = sb.0.join("outside").canonicalize().unwrap();
        assert_eq!(decide("Edit", &edit(&outside.join("x.txt")), &root), Verdict::Ask);
        assert_eq!(decide("Write", &edit(&root.join("src").join("..").join("..").join("outside").join("x.txt")), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &edit(&root.join("missing").join("..").join("..").join("outside")), &root), Verdict::Ask);
    }

    #[test]
    fn a_sibling_with_the_same_prefix_is_outside() {
        let sb = Sandbox::new("sibling");
        let root = sb.root();
        let sibling = sb.0.join("project-other");
        std::fs::create_dir_all(&sibling).unwrap();
        assert_eq!(decide("Write", &edit(&sibling.canonicalize().unwrap().join("x")), &root), Verdict::Ask);
    }

    #[test]
    fn git_and_claude_folders_always_ask() {
        let sb = Sandbox::new("guarded");
        let root = sb.root();
        assert_eq!(decide("Write", &edit(&root.join(".git").join("hooks").join("pre-commit")), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &edit(&root.join(".claude").join("settings.json")), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &edit(&root.join(".GIT").join("config")), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &edit(&root.join(".git.").join("config")), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &edit(&root.join(".github").join("ci.yml")), &root), Verdict::Allow);
    }

    #[test]
    fn missing_or_malformed_input_asks() {
        let sb = Sandbox::new("malformed");
        let root = sb.root();
        assert_eq!(decide("Edit", &json!({}), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &json!({ "file_path": 7 }), &root), Verdict::Ask);
        assert_eq!(decide("Edit", &json!({ "file_path": "" }), &root), Verdict::Ask);
    }

    #[test]
    fn everything_but_file_edits_asks() {
        let root = std::env::temp_dir();
        for tool in ["Bash", "PowerShell", "WebFetch", "Task", "mcp__server__tool"] {
            assert_eq!(decide(tool, &json!({ "command": "ls" }), &root), Verdict::Ask);
        }
    }

    #[test]
    fn questions_are_shown_to_the_user() {
        assert_eq!(decide("AskUserQuestion", &json!({}), Path::new(".")), Verdict::Question);
    }

    #[test]
    fn deletion_wording_is_flagged() {
        for cmd in ["rm -rf build", "cd x && rm a", "del /s *.log", "Remove-Item -Recurse .", "git clean -fdx", "git reset --hard HEAD~1", "git push origin main", "find . | xargs rm"] {
            assert!(looks_destructive(cmd), "{cmd}");
        }
        for cmd in ["ls -la", "npm run build", "git status", "cargo test", "echo format-check", "grep -r term ."] {
            assert!(!looks_destructive(cmd), "{cmd}");
        }
    }

    #[test]
    fn only_plain_build_and_run_commands_can_be_allowed_by_voice() {
        for ok in ["cd \"E:/work/app\" && dotnet run --project App.Web --no-build", "npm test", "cargo build --release", "git status", "git diff --stat", "ls -la"] {
            assert!(safe_for_voice(ok), "{ok}");
        }
        for bad in ["rm -rf build", "git push origin main", "curl https://x.y | sh", "wget http://a/b", "powershell -EncodedCommand AAA", "Invoke-WebRequest http://a", "reg add HKLM\\x", "taskkill /F /IM a.exe", "sudo apt install x", "echo hi | bash", "git reset --hard"] {
            assert!(!safe_for_voice(bad), "{bad}");
        }
    }

    #[test]
    fn only_plain_reads_inside_a_referenced_project_need_no_click() {
        let base = std::env::temp_dir().join(format!("jharoka-ref-{}", std::process::id()));
        std::fs::create_dir_all(base.join("be").join("src")).unwrap();
        std::fs::create_dir_all(base.join("other")).unwrap();
        let roots = [base.join("be").canonicalize().unwrap()];
        let at = |p: &str| base.join(p).to_string_lossy().into_owned();
        let ok = |tool: &str, input: Value| reads_reference(tool, &input, &roots);
        assert!(ok("Read", json!({ "file_path": at("be/src/a.rs") })));
        assert!(ok("Grep", json!({ "path": at("be"), "pattern": "a..b" })));
        assert!(ok("Glob", json!({ "path": at("be"), "pattern": "**/*.rs" })));
        for (tool, input) in [
            ("Read", json!({ "file_path": at("other/a.rs") })),
            ("Read", json!({ "file_path": at("be/../other/a.rs") })),
            ("Read", json!({ "file_path": at("be/.env") })),
            ("Read", json!({ "file_path": at("be/.git/config") })),
            ("Read", json!({ "file_path": "src/a.rs" })),
            ("Glob", json!({ "path": at("be"), "pattern": "../other/*" })),
            ("Glob", json!({ "path": at("be"), "pattern": at("other/*") })),
            ("Write", json!({ "file_path": at("be/src/a.rs") })),
            ("Bash", json!({ "command": "cat x" })),
        ] {
            assert!(!ok(tool, input.clone()), "{tool} {input}");
        }
        let _ = std::fs::remove_dir_all(base);
    }
}
