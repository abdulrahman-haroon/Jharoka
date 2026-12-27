#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Size {
    S,
    M,
    L,
}

impl Size {
    pub fn label(self) -> &'static str {
        match self {
            Size::S => "small",
            Size::M => "medium",
            Size::L => "large",
        }
    }
}

const LARGE_WORDS: [&str; 6] = ["migrate", "migration", "redesign", "architecture", "rearchitect", "rewrite"];
const SMALL_VERBS: [&str; 9] = ["fix", "rename", "change", "update", "bump", "remove", "delete", "add", "make"];
const SMALL_CHARS: usize = 160;
const LARGE_CHARS: usize = 1200;

pub fn classify(text: &str) -> Size {
    let text = text.trim().to_lowercase();
    if ["just do it", "skip planning", "skip the plan"].iter().any(|p| text.contains(p)) {
        return Size::S;
    }
    if text.contains("full workflow") {
        return Size::L;
    }
    let mut words = text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty());
    if text.chars().count() > LARGE_CHARS || words.clone().any(|w| LARGE_WORDS.contains(&w)) {
        return Size::L;
    }
    let one_action = text.chars().count() <= SMALL_CHARS && !text.contains(" and ") && words.next().is_some_and(|w| SMALL_VERBS.contains(&w));
    if one_action { Size::S } else { Size::M }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_follow_the_words_and_overrides_win() {
        let cases = [
            ("Fix the typo in the header", Size::S),
            ("Add a filter to the list and save it between visits", Size::M),
            ("The list is slow sometimes", Size::M),
            ("Migrate the settings to the new format", Size::L),
            ("Rename this, full workflow", Size::L),
            ("Redesign the page, just do it", Size::S),
        ];
        for (text, size) in cases {
            assert_eq!(classify(text), size, "{text}");
        }
    }
}
