const GENERIC: [&str; 16] = ["system", "app", "api", "project", "service", "frontend", "backend", "fe", "be", "repo", "main", "core", "web", "site", "server", "client"];
const FILLER: [&str; 14] = ["the", "a", "an", "of", "my", "project", "to", "in", "on", "for", "and", "then", "called", "named"];
const SURE: f32 = 0.88;
const MARGIN: f32 = 0.08;
const MAYBE: f32 = 0.70;
const MAX_WORDS: usize = 4;
const MIN_PREFIX_SHARE: f32 = 0.6;

#[derive(Debug, Clone, PartialEq)]
pub enum Match {
    Sure(usize),
    Maybe(Vec<usize>),
    None,
}

pub fn tokens(name: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut previous: Option<char> = None;
    for c in name.chars() {
        if !c.is_alphanumeric() {
            if !current.is_empty() {
                out.push(std::mem::take(&mut current));
            }
            previous = None;
            continue;
        }
        let boundary = previous.is_some_and(|p| (p.is_lowercase() && c.is_uppercase()) || (p.is_alphabetic() != c.is_alphabetic()));
        if boundary && !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
        current.extend(c.to_lowercase());
        previous = Some(c);
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

fn core(name: &str) -> String {
    let all = tokens(name);
    let kept: Vec<&String> = all.iter().filter(|t| !GENERIC.contains(&t.as_str())).collect();
    if kept.is_empty() { all.concat() } else { kept.into_iter().map(String::as_str).collect() }
}

fn compact(name: &str) -> String {
    tokens(name).concat()
}

fn jaro(a: &[char], b: &[char]) -> f32 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let window = (a.len().max(b.len()) / 2).saturating_sub(1);
    let (mut used_a, mut used_b) = (vec![false; a.len()], vec![false; b.len()]);
    let mut matches = 0usize;
    for (i, ca) in a.iter().enumerate() {
        for j in i.saturating_sub(window)..(i + window + 1).min(b.len()) {
            if !used_b[j] && b[j] == *ca {
                used_a[i] = true;
                used_b[j] = true;
                matches += 1;
                break;
            }
        }
    }
    if matches == 0 {
        return 0.0;
    }
    let mut swaps = 0usize;
    let mut k = 0;
    for (i, ca) in a.iter().enumerate() {
        if used_a[i] {
            while !used_b[k] {
                k += 1;
            }
            if *ca != b[k] {
                swaps += 1;
            }
            k += 1;
        }
    }
    let m = matches as f32;
    (m / a.len() as f32 + m / b.len() as f32 + (m - swaps as f32 / 2.0) / m) / 3.0
}

pub fn jaro_winkler(a: &str, b: &str) -> f32 {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let j = jaro(&a, &b);
    let prefix = a.iter().zip(&b).take(4).take_while(|(x, y)| x == y).count() as f32;
    j + prefix * 0.1 * (1.0 - j)
}

fn phonetic(word: &str) -> String {
    let mut out = String::new();
    let mut last = '\0';
    for (i, c) in word.to_lowercase().chars().enumerate() {
        let mapped = match c {
            'a' | 'e' | 'i' | 'o' | 'u' | 'y' | 'h' | 'w' => {
                if i == 0 { c } else { continue }
            }
            'c' | 'q' | 'k' => 'k',
            'z' | 's' => 's',
            'v' | 'f' => 'f',
            'd' | 't' => 't',
            'b' | 'p' => 'p',
            'g' | 'j' => 'g',
            other => other,
        };
        if mapped != last {
            out.push(mapped);
            last = mapped;
        }
    }
    out
}

pub fn score(spoken: &[String], project: &str) -> f32 {
    let said: String = spoken.concat();
    let full = compact(project);
    if said.is_empty() || full.is_empty() {
        return 0.0;
    }
    if said == full {
        return 1.0;
    }
    let core = core(project);
    if said == core {
        return 0.95;
    }
    if said.chars().count() >= 5 && full.starts_with(&said) && said.chars().count() as f32 / full.chars().count() as f32 >= MIN_PREFIX_SHARE {
        return 0.93;
    }
    let project_tokens = tokens(project);
    let spoken_len = said.chars().count() as f32;
    let inside = !spoken.is_empty() && project_tokens.windows(spoken.len()).any(|w| w == spoken) && spoken_len / full.chars().count() as f32 >= 0.55;
    if inside {
        return 0.9;
    }
    let similar = jaro_winkler(&said, &core).max(jaro_winkler(&said, &full));
    let sounds = if said.chars().count() >= 5 && phonetic(&said) == phonetic(&core) { 0.88 } else { 0.0 };
    (similar * 0.93).max(sounds)
}

fn ranked(spoken: &[String], projects: &[String]) -> Vec<(usize, f32)> {
    let mut all: Vec<(usize, f32)> = projects.iter().enumerate().map(|(i, p)| (i, score(spoken, p))).collect();
    all.sort_by(|a, b| b.1.total_cmp(&a.1));
    all
}

pub fn resolve_phrase(spoken: &[String], projects: &[String]) -> Match {
    let all = ranked(spoken, projects);
    let Some(&(best, top)) = all.first() else { return Match::None };
    let second = all.get(1).map_or(0.0, |s| s.1);
    if top >= SURE && top - second >= MARGIN {
        return Match::Sure(best);
    }
    if top >= MAYBE {
        let close: Vec<usize> = all.iter().take(3).filter(|(_, s)| *s >= MAYBE && top - *s < MARGIN).map(|(i, _)| *i).collect();
        return Match::Maybe(close);
    }
    Match::None
}

/// The best project mentioned anywhere in a sentence, by sliding a window of up to four words over it.
pub fn find_in_sentence(sentence: &str, projects: &[String]) -> (Match, Option<(usize, usize)>) {
    let words: Vec<String> = sentence.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();
    let mut best: Option<(Match, f32, usize, usize)> = None;
    for start in 0..words.len() {
        for len in 1..=MAX_WORDS.min(words.len() - start) {
            let window = &words[start..start + len];
            let (first, last) = (&window[0], &window[len - 1]);
            if window.iter().any(|w| w.is_empty()) || FILLER.contains(&first.as_str()) || FILLER.contains(&last.as_str()) {
                continue;
            }
            if window.iter().concat_len() < 5 {
                continue;
            }
            let m = resolve_phrase(window, projects);
            let value = match &m {
                Match::Sure(i) => 2.0 + score(window, &projects[*i]),
                Match::Maybe(list) if score(window, &projects[list[0]]) >= 0.8 => score(window, &projects[list[0]]),
                _ => continue,
            };
            if best.as_ref().is_none_or(|(_, v, _, _)| value > *v) {
                best = Some((m, value, start, start + len));
            }
        }
    }
    match best {
        Some((m, _, start, end)) => (m, Some((start, end))),
        None => (Match::None, None),
    }
}

trait ConcatLen {
    fn concat_len(self) -> usize;
}

impl<'a, I: Iterator<Item = &'a String>> ConcatLen for I {
    fn concat_len(self) -> usize {
        self.map(|w| w.chars().count()).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn projects() -> Vec<String> {
        ["ExpenseTrackerSystem", "AgentPulse", "web-portal", "inventory-api", "BudgetTrackerSystem", "B2C_FE", "dotnet-security-analyzers"].iter().map(|s| s.to_string()).collect()
    }

    fn spoken(text: &str) -> Vec<String> {
        text.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn names_split_on_case_separators_and_digits() {
        assert_eq!(tokens("BudgetTrackerSystem"), ["budget", "tracker", "system"]);
        assert_eq!(tokens("web-portal"), ["web", "portal"]);
        assert_eq!(tokens("B2C_FE"), ["b", "2", "c", "fe"]);
    }

    #[test]
    fn spaces_and_missing_generic_endings_still_match() {
        assert_eq!(resolve_phrase(&spoken("budget tracker"), &projects()), Match::Sure(4));
        assert_eq!(resolve_phrase(&spoken("expense tracker"), &projects()), Match::Sure(0));
        assert_eq!(resolve_phrase(&spoken("agent pulse"), &projects()), Match::Sure(1));
        assert_eq!(resolve_phrase(&spoken("inventory"), &projects()), Match::Sure(3));
    }

    #[test]
    fn mishearings_match_or_are_offered() {
        assert!(matches!(resolve_phrase(&spoken("agent puls"), &projects()), Match::Sure(1) | Match::Maybe(_)));
        assert_eq!(resolve_phrase(&spoken("banana"), &projects()), Match::None);
    }

    #[test]
    fn two_close_names_are_offered_not_guessed() {
        let two: Vec<String> = ["ExpenseTrackerSystem", "BudgetTrackerSystem"].iter().map(|s| s.to_string()).collect();
        match resolve_phrase(&spoken("tracker system"), &two) {
            Match::Maybe(list) => assert_eq!(list.len(), 2),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_name_inside_a_long_sentence_is_found() {
        let sentence = "okay so what I want you to do is to first ask Claude to open the project of Budget Tracker I believe that's called and add some more graphs";
        let (m, at) = find_in_sentence(sentence, &projects());
        assert_eq!(m, Match::Sure(4));
        assert!(at.is_some());
        assert_eq!(find_in_sentence("fix the failing test and run it again please", &projects()).0, Match::None);
    }
}
