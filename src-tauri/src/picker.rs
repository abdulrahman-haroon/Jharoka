use std::collections::HashMap;

const STOP: [&str; 44] = [
    "a", "an", "the", "to", "of", "in", "on", "for", "and", "or", "it", "is", "that", "this", "with", "ask", "claude", "please", "can", "could", "you", "i", "me", "my", "want", "add", "make", "some", "new", "feature", "chat", "project", "do", "so", "then", "just", "now", "also", "have", "get", "go", "need", "would", "like",
];
const CONFIDENT_SCORE: f32 = 0.72;
const CONFIDENT_GAP: f32 = 0.20;
const FRESH_HOURS: f32 = 24.0;
const NEW_TOPIC_BELOW: f32 = 0.15;
const NEW_IF_OLDER_HOURS: f32 = 72.0;
const RECENCY_HOURS: f32 = 36.0;
const MAX_SHOWN: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum State {
    IdleInApp,
    Resumable,
    OpenElsewhere,
    Waiting,
    Busy,
}

#[derive(Debug, Clone)]
pub struct Candidate {
    pub id: String,
    pub title: String,
    pub text: String,
    pub age_hours: f32,
    pub state: State,
    pub continuity: bool,
    pub place: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Ranked {
    pub id: String,
    pub title: String,
    pub score: f32,
    pub topic: f32,
    pub age_hours: f32,
    pub state: State,
    pub place: String,
    pub matches: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Decision {
    Auto { id: String, why: String },
    New { why: String },
    Ask { options: Vec<Ranked>, recommended: usize },
}

fn stem(word: &str) -> String {
    for suffix in ["ing", "es", "ed", "s"] {
        if word.len() > suffix.len() + 2 && word.ends_with(suffix) {
            return word[..word.len() - suffix.len()].to_string();
        }
    }
    word.to_string()
}

pub fn terms(text: &str, ignore: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut previous: Option<char> = None;
    let mut flush = |word: &mut String, out: &mut Vec<String>| {
        if word.len() > 1 && !STOP.contains(&word.as_str()) && !ignore.iter().any(|i| i == word) {
            out.push(stem(word));
        }
        word.clear();
    };
    for c in text.chars() {
        if !c.is_alphanumeric() {
            flush(&mut word, &mut out);
            previous = None;
            continue;
        }
        if previous.is_some_and(|p| p.is_lowercase() && c.is_uppercase()) {
            flush(&mut word, &mut out);
        }
        word.extend(c.to_lowercase());
        previous = Some(c);
    }
    flush(&mut word, &mut out);
    out
}

fn bm25(query: &[String], docs: &[Vec<String>]) -> Vec<f32> {
    let (k1, b) = (1.2f32, 0.75f32);
    let n = docs.len() as f32;
    let average = (docs.iter().map(Vec::len).sum::<usize>() as f32 / n.max(1.0)).max(1.0);
    let mut containing: HashMap<&str, f32> = HashMap::new();
    for term in query {
        containing.entry(term.as_str()).or_insert_with(|| docs.iter().filter(|d| d.contains(term)).count() as f32);
    }
    docs.iter()
        .map(|doc| {
            query
                .iter()
                .map(|term| {
                    let frequency = doc.iter().filter(|t| *t == term).count() as f32;
                    if frequency == 0.0 {
                        return 0.0;
                    }
                    let seen = containing[term.as_str()];
                    let idf = ((n - seen + 0.5) / (seen + 0.5) + 1.0).ln();
                    idf * frequency * (k1 + 1.0) / (frequency + k1 * (1.0 - b + b * doc.len() as f32 / average))
                })
                .sum()
        })
        .collect()
}

fn state_weight(state: State) -> f32 {
    match state {
        State::IdleInApp => 1.0,
        State::Resumable => 0.8,
        State::OpenElsewhere => 0.5,
        State::Waiting => 0.3,
        State::Busy => 0.0,
    }
}

pub fn rank(utterance: &str, ignore: &[String], candidates: &[Candidate]) -> Vec<Ranked> {
    let query = terms(utterance, ignore);
    let docs: Vec<Vec<String>> = candidates
        .iter()
        .map(|c| {
            let mut doc = terms(&c.title, ignore);
            doc.extend(terms(&c.title, ignore));
            doc.extend(terms(&c.text, ignore));
            doc
        })
        .collect();
    let raw = bm25(&query, &docs);
    let top = raw.iter().copied().fold(0.0f32, f32::max);
    let mut ranked: Vec<Ranked> = candidates
        .iter()
        .zip(&raw)
        .map(|(c, r)| {
            let topic = if top >= 1.0 { r / top } else { 0.0 };
            let recency = (-c.age_hours / RECENCY_HOURS).exp();
            let score = 0.40 * recency + 0.35 * topic + 0.15 * state_weight(c.state) + 0.10 * f32::from(u8::from(c.continuity));
            let doc = terms(&format!("{} {}", c.title, c.text), ignore);
            let mut matches: Vec<String> = query.iter().filter(|t| doc.contains(t)).cloned().collect();
            matches.dedup();
            matches.truncate(3);
            Ranked { id: c.id.clone(), title: c.title.clone(), score, topic, age_hours: c.age_hours, state: c.state, place: c.place.clone(), matches }
        })
        .collect();
    ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
    ranked
}

fn sendable(r: &Ranked) -> bool {
    r.state != State::Busy
}

/// Whether to continue a chat on its own, start fresh on its own, or ask once.
pub fn decide(utterance: &str, ignore: &[String], candidates: &[Candidate]) -> Decision {
    let ranked = rank(utterance, ignore, candidates);
    let usable: Vec<&Ranked> = ranked.iter().filter(|r| sendable(r)).collect();
    let starts_fresh = {
        let lower = utterance.to_lowercase();
        ["new feature", "build a new", "start a new", "brand new", "from scratch"].iter().any(|p| lower.contains(p))
    };
    let Some(best) = usable.first() else { return Decision::New { why: "there is no chat to continue".into() } };
    let second = usable.get(1).map_or(0.0, |r| r.score);
    let only_fresh = usable.iter().filter(|r| r.age_hours < FRESH_HOURS).count() == 1 && best.age_hours < FRESH_HOURS;
    let confident = (best.score >= CONFIDENT_SCORE && best.score - second >= CONFIDENT_GAP) || only_fresh;
    let nothing_fits = usable.iter().all(|r| r.topic < NEW_TOPIC_BELOW) && best.age_hours > NEW_IF_OLDER_HOURS;
    if starts_fresh && !confident {
        return Decision::New { why: "you asked for something new".into() };
    }
    if nothing_fits {
        return Decision::New { why: "none of the earlier chats is about this".into() };
    }
    if confident && !starts_fresh {
        let why = if best.matches.is_empty() { "most recent chat".to_string() } else { format!("matches {}", best.matches.join(", ")) };
        return Decision::Auto { id: best.id.clone(), why };
    }
    let options: Vec<Ranked> = usable.into_iter().take(MAX_SHOWN).cloned().collect();
    Decision::Ask { options, recommended: 0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(id: &str, title: &str, text: &str, hours: f32, state: State) -> Candidate {
        Candidate { id: id.into(), title: title.into(), text: text.into(), age_hours: hours, state, continuity: false, place: String::new() }
    }

    fn world() -> Vec<Candidate> {
        vec![
            cand("login", "Fix login redirect", "the redirect after login loops on expired token", 20.0, State::Resumable),
            cand("charts", "Add dashboard charts", "spending by category donut chart", 70.0, State::Resumable),
            cand("settings", "Refactor settings page", "split the settings form into sections", 120.0, State::OpenElsewhere),
        ]
    }

    #[test]
    fn terms_drop_filler_split_camel_case_and_stem() {
        assert_eq!(terms("Please add the LoginRedirect tests", &[]), ["login", "redirect", "test"]);
        assert_eq!(terms("fix budget tracker", &["budget".to_string()]), ["fix", "tracker"]);
    }

    #[test]
    fn a_chat_that_matches_the_topic_and_is_recent_is_chosen_on_its_own() {
        match decide("fix the login redirect bug when the token expires", &[], &world()) {
            Decision::Auto { id, why } => {
                assert_eq!(id, "login");
                assert!(why.contains("login"), "{why}");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn an_unclear_request_asks_once_with_the_best_first() {
        let candidates = vec![cand("a", "Add export", "export csv", 30.0, State::Resumable), cand("b", "Add import", "import csv", 32.0, State::Resumable), cand("c", "Fix typo", "readme typo", 40.0, State::Resumable)];
        match decide("work on the csv thing", &[], &candidates) {
            Decision::Ask { options, recommended } => {
                assert_eq!(recommended, 0);
                assert_eq!(options.len(), 3);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_new_feature_unrelated_to_old_chats_starts_fresh() {
        assert!(matches!(decide("add a dark mode feature", &[], &[cand("old", "Fix typo", "readme typo", 200.0, State::Resumable)]), Decision::New { .. }));
        assert!(matches!(decide("start a new feature for exports", &[], &world()), Decision::New { .. } | Decision::Ask { .. }));
    }

    #[test]
    fn nothing_to_continue_means_new_and_busy_chats_are_never_offered() {
        assert!(matches!(decide("fix it", &[], &[]), Decision::New { .. }));
        assert!(matches!(decide("fix it", &[], &[cand("x", "Busy", "", 1.0, State::Busy)]), Decision::New { .. }));
        let mixed = vec![cand("x", "Busy one", "login", 1.0, State::Busy), cand("y", "Login chat", "login", 5.0, State::Resumable)];
        match decide("fix login", &[], &mixed) {
            Decision::Auto { id, .. } => assert_eq!(id, "y"),
            other => panic!("{other:?}"),
        }
    }
}
