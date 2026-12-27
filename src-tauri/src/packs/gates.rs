use crate::actions;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use tree_sitter::{Language, Node, Parser};

const MAX_FILE_BYTES: usize = 1_000_000;
const DIRECTIVES: [&str; 9] = ["eslint", "@ts-", "type:", "noqa", "SAFETY:", "prettier-ignore", "SPDX-", "Copyright", "pylint:"];
const SECRET_PREFIXES: [(&str, usize); 5] = [("AKIA", 16), ("ghp_", 30), ("github_pat_", 30), ("sk-", 32), ("xoxb-", 20)];

#[derive(Debug, PartialEq)]
pub struct Changed {
    pub path: String,
    pub lines: Vec<(usize, String)>,
}

pub fn snapshot(dir: &str, scratch: &Path) -> Option<String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    std::fs::create_dir_all(scratch).ok()?;
    let index = scratch.join(format!("index-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let real = actions::git_in(dir, &["rev-parse", "--git-path", "index"]).ok()?;
    let _ = std::fs::copy(Path::new(dir).join(real.trim()), &index);
    let tree = actions::git_with_index(dir, &index, &["add", "-A"]).and_then(|_| actions::git_with_index(dir, &index, &["write-tree"]));
    let _ = std::fs::remove_file(&index);
    tree.ok().map(|t| t.trim().to_string())
}

pub fn changes(dir: &str, from: &str, to: &str) -> Result<Vec<Changed>, String> {
    actions::git_in(dir, &["diff", "-U0", "--no-color", "--no-renames", "--no-ext-diff", "--relative", "--diff-filter=AM", from, to]).map(|d| parse_diff(&d))
}

pub fn parse_diff(diff: &str) -> Vec<Changed> {
    let mut files: Vec<Changed> = Vec::new();
    let (mut in_hunk, mut at) = (false, 0);
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            in_hunk = false;
        } else if let Some(path) = line.strip_prefix("+++ b/").filter(|_| !in_hunk) {
            files.push(Changed { path: path.trim_end_matches('\t').to_string(), lines: Vec::new() });
        } else if line.starts_with("@@ ") {
            in_hunk = true;
            at = line.split_whitespace().nth(2).and_then(|r| r.trim_start_matches('+').split(',').next()).and_then(|n| n.parse().ok()).unwrap_or(0);
        } else if let Some(added) = line.strip_prefix('+').filter(|_| in_hunk) {
            if let Some(file) = files.last_mut() {
                file.lines.push((at, added.to_string()));
            }
            at += 1;
        }
    }
    files
}

fn language(path: &str) -> Option<Language> {
    Some(match path.rsplit_once('.')?.1 {
        "rs" => tree_sitter_rust::LANGUAGE.into(),
        "ts" | "mts" | "cts" => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
        "tsx" => tree_sitter_typescript::LANGUAGE_TSX.into(),
        "js" | "jsx" | "mjs" | "cjs" => tree_sitter_javascript::LANGUAGE.into(),
        "py" => tree_sitter_python::LANGUAGE.into(),
        "cs" => tree_sitter_c_sharp::LANGUAGE.into(),
        "css" => tree_sitter_css::LANGUAGE.into(),
        _ => return None,
    })
}

fn collect<'a>(node: Node<'a>, out: &mut Vec<Node<'a>>) {
    let mut cursor = node.walk();
    let mut depth = 0usize;
    loop {
        let node = cursor.node();
        let comment = node.kind().contains("comment") && node.is_named();
        if comment && !node.parent().is_some_and(|p| p.kind().contains("comment")) {
            out.push(node);
        }
        if !comment && cursor.goto_first_child() {
            depth += 1;
            continue;
        }
        while !cursor.goto_next_sibling() {
            if depth == 0 {
                return;
            }
            cursor.goto_parent();
            depth -= 1;
        }
    }
}

fn is_doc(text: &str) -> bool {
    ["///", "//!", "/**"].iter().any(|p| text.starts_with(p))
}

pub fn comments(path: &str, source: &str, added: &[(usize, String)]) -> Vec<(usize, String)> {
    let Some(language) = language(path).filter(|_| source.len() <= MAX_FILE_BYTES) else { return Vec::new() };
    let mut parser = Parser::new();
    if parser.set_language(&language).is_err() {
        return Vec::new();
    }
    let Some(tree) = parser.parse(source, None) else { return Vec::new() };
    let mut nodes = Vec::new();
    collect(tree.root_node(), &mut nodes);
    let found: Vec<(usize, String, bool)> = nodes
        .iter()
        .map(|n| {
            let (first, last) = (n.start_position().row + 1, n.end_position().row + 1);
            let new = added.iter().any(|(line, _)| (first..=last).contains(line));
            (first, source[n.byte_range()].trim().to_string(), new)
        })
        .collect();
    let documented = found.iter().any(|(_, text, new)| !new && is_doc(text));
    found
        .into_iter()
        .filter(|(line, text, new)| *new && !(*line == 1 && text.starts_with("#!")) && !text.starts_with("/// <reference") && !DIRECTIVES.iter().any(|d| text.contains(d)) && !(documented && is_doc(text)))
        .map(|(line, text, _)| (line, text.lines().next().unwrap_or("").chars().take(120).collect()))
        .collect()
}

pub fn has_secret(line: &str) -> bool {
    if line.contains("-----BEGIN") && line.contains("PRIVATE KEY") {
        return true;
    }
    SECRET_PREFIXES.iter().any(|(prefix, length)| {
        line.match_indices(prefix).any(|(i, _)| {
            let before_ok = !line[..i].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric());
            let tail = line[i + prefix.len()..].chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).count();
            before_ok && tail >= *length
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(path: &str, source: &str) -> Vec<usize> {
        let added: Vec<(usize, String)> = source.lines().enumerate().map(|(i, l)| (i + 1, l.to_string())).collect();
        comments(path, source, &added).into_iter().map(|(line, _)| line).collect()
    }

    #[test]
    fn comments_are_found_in_each_language_but_not_inside_strings() {
        assert_eq!(found("a.rs", "let u = \"https://x.dev\";\n// note\nlet a = 1; /* b */\n"), vec![2, 3]);
        assert_eq!(found("a.ts", "const u = \"//no\";\nconst t = `/* no */`;\n// yes\n"), vec![3]);
        assert_eq!(found("a.tsx", "const a = <p>// no</p>;\nconst b = <p>{/* yes */}</p>;\n"), vec![2]);
        assert_eq!(found("a.js", "// yes\nconst r = /\\/\\//;\n"), vec![1]);
        assert_eq!(found("a.py", "u = '# no'\n# yes\n"), vec![2]);
        assert_eq!(found("a.cs", "var u = \"//no\";\n// yes\n"), vec![2]);
        assert_eq!(found("a.css", "a { content: \"/* no */\"; }\n/* yes */\n"), vec![2]);
        assert!(found("a.txt", "// unknown language\n").is_empty());
    }

    #[test]
    fn licence_lines_directives_and_old_comments_are_allowed() {
        assert!(found("a.ts", "// SPDX-License-Identifier: MIT\n// eslint-disable-next-line\nconst a = 1;\n").is_empty());
        assert!(found("a.py", "#!/usr/bin/env python\nx = 1  # type: ignore\n").is_empty());
        assert!(comments("a.rs", "// old\nlet a = 1;\n", &[(2, "let a = 1;".into())]).is_empty());
        assert!(comments("a.rs", "/// old\nfn a() {}\n/// new\nfn b() {}\n", &[(3, String::new()), (4, String::new())]).is_empty());
    }

    #[test]
    fn a_diff_lists_added_lines_with_their_numbers() {
        let diff = "diff --git a/x.rs b/x.rs\n--- a/x.rs\n+++ b/x.rs\n@@ -1,0 +2,2 @@\n+one\n+++ two\n";
        assert_eq!(parse_diff(diff), vec![Changed { path: "x.rs".into(), lines: vec![(2, "one".into()), (3, "++ two".into())] }]);
    }

    #[test]
    fn keys_are_flagged_and_ordinary_words_are_not() {
        assert!(has_secret(&format!("token = \"{}{}\"", "ghp_", "a".repeat(36))));
        assert!(has_secret(&format!("{} RSA {}", "-----BEGIN", "PRIVATE KEY-----")));
        assert!(!has_secret("the task-runner-with-a-very-long-descriptive-name-here"));
    }
}
