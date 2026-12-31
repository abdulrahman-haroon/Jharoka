use std::path::Path;

const MAX_LINKS: usize = 300;
const MAX_NAME: usize = 320;

pub type Link = [String; 2];

pub fn load(path: &Path) -> Vec<Link> {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn valid(name: &str) -> bool {
    !name.trim().is_empty() && name.chars().count() <= MAX_NAME && !name.chars().any(char::is_control)
}

fn same(link: &Link, a: &str, b: &str) -> bool {
    let is = |x: &str, y: &str| x.eq_ignore_ascii_case(y);
    (is(&link[0], a) && is(&link[1], b)) || (is(&link[0], b) && is(&link[1], a))
}

pub fn add(list: &mut Vec<Link>, a: &str, b: &str) -> Result<(), String> {
    let (a, b) = (a.trim(), b.trim());
    if !valid(a) || !valid(b) {
        return Err("That isn't a project name.".into());
    }
    if a.eq_ignore_ascii_case(b) {
        return Err("A project can't be linked to itself.".into());
    }
    if list.iter().any(|l| same(l, a, b)) {
        return Ok(());
    }
    if list.len() >= MAX_LINKS {
        return Err(format!("At most {MAX_LINKS} links can be saved."));
    }
    list.push([a.to_string(), b.to_string()]);
    Ok(())
}

pub fn remove(list: &mut Vec<Link>, a: &str, b: &str) {
    list.retain(|l| !same(l, a.trim(), b.trim()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_has_no_direction_and_no_duplicates() {
        let mut list = Vec::new();
        add(&mut list, "Portal_FE", "Portal_API").unwrap();
        add(&mut list, "portal_api", " PORTAL_FE ").unwrap();
        assert_eq!(list.len(), 1);
        remove(&mut list, "Portal_API", "Portal_FE");
        assert!(list.is_empty());
    }

    #[test]
    fn odd_names_self_links_and_too_many_are_refused() {
        let mut list = Vec::new();
        assert!(add(&mut list, "a", "A").is_err());
        assert!(add(&mut list, "", "b").is_err());
        assert!(add(&mut list, "a\nb", "c").is_err());
        assert!(add(&mut list, &"x".repeat(MAX_NAME + 1), "c").is_err());
        for i in 0..MAX_LINKS {
            add(&mut list, &format!("a{i}"), &format!("b{i}")).unwrap();
        }
        assert!(add(&mut list, "one", "more").is_err());
        assert!(add(&mut list, "a1", "b1").is_ok());
    }

    #[test]
    fn a_missing_or_broken_file_means_no_links() {
        let dir = std::env::temp_dir().join(format!("jharoka-links-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir.join("none.json")).is_empty());
        std::fs::write(dir.join("bad.json"), "{{{").unwrap();
        assert!(load(&dir.join("bad.json")).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
