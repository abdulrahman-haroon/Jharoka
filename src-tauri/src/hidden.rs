use std::path::Path;

const MAX_HIDDEN: usize = 500;
const MAX_NAME: usize = 120;

pub fn load(path: &Path) -> Vec<String> {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn is_hidden(list: &[String], name: &str) -> bool {
    list.iter().any(|h| h.eq_ignore_ascii_case(name))
}

pub fn hide(list: &mut Vec<String>, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err("That isn't a project name.".into());
    }
    if is_hidden(list, name) {
        return Ok(());
    }
    if list.len() >= MAX_HIDDEN {
        return Err(format!("At most {MAX_HIDDEN} projects can be hidden."));
    }
    list.push(name.to_string());
    list.sort_by_key(|n| n.to_lowercase());
    Ok(())
}

pub fn show(list: &mut Vec<String>, name: &str) {
    list.retain(|h| !h.eq_ignore_ascii_case(name.trim()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hiding_is_case_insensitive_sorted_and_reversible() {
        let mut list = Vec::new();
        hide(&mut list, " Zeta ").unwrap();
        hide(&mut list, "alpha").unwrap();
        hide(&mut list, "ALPHA").unwrap();
        assert_eq!(list, ["alpha", "Zeta"]);
        assert!(is_hidden(&list, "ZETA") && !is_hidden(&list, "beta"));
        show(&mut list, "zeta");
        assert_eq!(list, ["alpha"]);
        show(&mut list, "missing");
        assert_eq!(list.len(), 1);
    }

    #[test]
    fn odd_names_and_too_many_are_refused() {
        let mut list = Vec::new();
        assert!(hide(&mut list, "  ").is_err());
        assert!(hide(&mut list, "a\nb").is_err());
        assert!(hide(&mut list, &"x".repeat(121)).is_err());
        for i in 0..MAX_HIDDEN {
            hide(&mut list, &format!("p{i}")).unwrap();
        }
        assert!(hide(&mut list, "one more").is_err());
        assert!(hide(&mut list, "p1").is_ok());
    }

    #[test]
    fn a_missing_or_broken_file_means_nothing_is_hidden() {
        let dir = std::env::temp_dir().join(format!("jharoka-hidden-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir.join("none.json")).is_empty());
        std::fs::write(dir.join("bad.json"), "{{{").unwrap();
        assert!(load(&dir.join("bad.json")).is_empty());
        std::fs::write(dir.join("ok.json"), r#"["a","b"]"#).unwrap();
        assert_eq!(load(&dir.join("ok.json")), ["a", "b"]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
