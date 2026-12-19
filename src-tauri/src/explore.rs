use crate::{actions, browse};
use std::path::Path;

const README_NAMES: [&str; 3] = ["README.md", "readme.md", "README"];
const MAX_README: u64 = 64 * 1024;
const MAX_LINE: usize = 200;
const SHOWN_FILES: usize = 5;

fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' | '_' | '`' | '#' | '>' | '[' | ']' => {}
            '(' if out.ends_with(' ') || out.is_empty() => out.push(c),
            _ if c.is_control() => out.push(' '),
            _ => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn first_paragraph(text: &str) -> Option<String> {
    let mut paragraph = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let skip = line.is_empty() || line.starts_with('#') || line.starts_with('<') || line.starts_with("![") || line.starts_with("[![") || line.starts_with("---") || line.starts_with("===") || line.starts_with('|');
        if skip {
            if !paragraph.is_empty() {
                break;
            }
            continue;
        }
        paragraph.push(plain(line));
    }
    let joined = paragraph.join(" ");
    let cut = joined.chars().take(MAX_LINE).collect::<String>();
    let sentence_end = cut.rfind(". ").map(|i| i + 1);
    let text = if joined.chars().count() > MAX_LINE { sentence_end.map_or(format!("{cut}…"), |i| cut[..i].to_string()) } else { joined };
    (!text.trim().is_empty()).then_some(text)
}

fn read_inside(root: &Path, name: &str) -> Option<String> {
    let path = root.join(name).canonicalize().ok()?;
    let meta = std::fs::metadata(&path).ok()?;
    (path.starts_with(root) && meta.is_file() && meta.len() <= MAX_README).then(|| std::fs::read_to_string(path).ok()).flatten()
}

fn manifest_description(root: &Path) -> Option<String> {
    let from_package = read_inside(root, "package.json").and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v.get("description")?.as_str().map(plain));
    let from_cargo = || {
        read_inside(root, "Cargo.toml")?.lines().find_map(|l| {
            let (key, value) = l.split_once('=')?;
            (key.trim() == "description").then(|| plain(value.trim().trim_matches('"')))
        })
    };
    from_package.or_else(from_cargo).filter(|d| !d.is_empty())
}

pub fn stack(root: &Path) -> Vec<&'static str> {
    let has = |name: &str| root.join(name).exists();
    let any_ext = |ext: &[&str]| {
        std::fs::read_dir(root).is_ok_and(|r| r.filter_map(Result::ok).any(|e| ext.iter().any(|x| e.file_name().to_string_lossy().to_ascii_lowercase().ends_with(x))))
    };
    let mut out = Vec::new();
    if has("Cargo.toml") {
        out.push("Rust");
    }
    if has("tsconfig.json") {
        out.push("TypeScript");
    } else if has("package.json") {
        out.push("JavaScript");
    }
    if any_ext(&[".sln", ".slnx", ".csproj"]) {
        out.push(".NET");
    }
    if has("pyproject.toml") || has("requirements.txt") {
        out.push("Python");
    }
    if has("go.mod") {
        out.push("Go");
    }
    if has("pom.xml") || has("build.gradle") {
        out.push("Java");
    }
    out
}

pub fn about(name: &str, root: &Path) -> String {
    let described = README_NAMES.iter().find_map(|n| read_inside(root, n)).and_then(|t| first_paragraph(&t)).or_else(|| manifest_description(root));
    let tech = stack(root);
    let uses = if tech.is_empty() { String::new() } else { format!(" It uses {}.", tech.join(", ")) };
    match described {
        Some(text) => format!("{name}: {}{}{uses}", text, if text.ends_with(['.', '…', '!', '?']) { "" } else { "." }),
        None => format!("{name} has no README I can read.{uses}"),
    }
}

pub fn recent_commits(log: &str) -> String {
    let lines: Vec<(&str, &str)> = log.lines().filter_map(|l| l.split_once('\t')).collect();
    match lines.as_slice() {
        [] => "There are no commits yet.".into(),
        [(when, subject)] => format!("The last commit was {when}: {subject}."),
        [(when, subject), rest @ ..] => format!("The last commit was {when}: {subject}. Before that: {}.", rest.iter().take(2).map(|(_, s)| *s).collect::<Vec<_>>().join("; ")),
    }
}

pub fn commits(folder: &str) -> Result<String, String> {
    let log = actions::git_in(folder, &["log", "-n", "3", "--format=%ar%x09%s"])?;
    let dirty = actions::git_in(folder, &["status", "--porcelain", "-uno"]).map(|s| s.lines().count()).unwrap_or(0);
    let tail = match dirty {
        0 => String::new(),
        1 => " One file has changed since.".into(),
        n => format!(" {n} files have changed since."),
    };
    Ok(format!("{}{tail}", recent_commits(&log)))
}

pub fn branch(folder: &str) -> Result<String, String> {
    actions::git_in(folder, &["rev-parse", "--abbrev-ref", "HEAD"]).map(|b| format!("It's on the {} branch.", b.trim()))
}

pub fn files(root: &Path, query: &str) -> String {
    let found = browse::find(root, query);
    match found.as_slice() {
        [] => format!("I couldn't find a file called {query}."),
        list => {
            let shown: Vec<&str> = list.iter().take(SHOWN_FILES).map(|f| f.path.as_str()).collect();
            let more = list.len().saturating_sub(SHOWN_FILES);
            format!("Found {}: {}{}", list.len().min(100), shown.join(", "), if more > 0 { format!(" and {more} more") } else { String::new() })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_real_paragraph_is_kept_and_cleaned() {
        let readme = "# Title\n\n[![CI](x)](y)\n\n<p align=\"center\">logo</p>\n\nA **tray app** for `agents`. It counts tokens\nand costs. More words follow here.\n\n## Install\nrun it";
        assert_eq!(first_paragraph(readme).unwrap(), "A tray app for agents. It counts tokens and costs. More words follow here.");
        assert_eq!(first_paragraph("# Only a title\n"), None);
        let long = format!("{} end", "word ".repeat(80));
        assert!(first_paragraph(&long).unwrap().chars().count() <= MAX_LINE + 1);
        let sentences = format!("First sentence is short. {}", "filler ".repeat(60));
        assert_eq!(first_paragraph(&sentences).unwrap(), "First sentence is short.");
    }

    #[test]
    fn commits_are_summarised_in_one_breath() {
        assert_eq!(recent_commits(""), "There are no commits yet.");
        assert_eq!(recent_commits("2 hours ago\tfix login"), "The last commit was 2 hours ago: fix login.");
        assert_eq!(recent_commits("2 hours ago\tfix login\n1 day ago\tadd api\n3 days ago\tinit"), "The last commit was 2 hours ago: fix login. Before that: add api; init.");
    }

    #[test]
    fn about_reads_the_readme_then_the_manifest_and_lists_the_stack() {
        let root = std::env::temp_dir().join(format!("jharoka-explore-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("Cargo.toml"), "[package]\nname = \"x\"\ndescription = \"A tiny tool\"\n").unwrap();
        let root = root.canonicalize().unwrap();
        assert_eq!(about("x", &root), "x: A tiny tool. It uses Rust.");
        std::fs::write(root.join("README.md"), "# X\n\nDoes the thing.\n").unwrap();
        assert_eq!(about("x", &root), "x: Does the thing. It uses Rust.");
        std::fs::remove_file(root.join("README.md")).unwrap();
        std::fs::remove_file(root.join("Cargo.toml")).unwrap();
        assert_eq!(about("x", &root), "x has no README I can read.");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src").join("login_page.rs"), "").unwrap();
        assert_eq!(files(&root, "login"), "Found 1: src/login_page.rs");
        assert_eq!(files(&root, "nothing"), "I couldn't find a file called nothing.");
        std::fs::remove_dir_all(root).unwrap();
    }
}
