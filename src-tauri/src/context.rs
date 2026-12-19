use jiff::{SignedDuration, Timestamp};
use std::collections::HashMap;

const FADE: SignedDuration = SignedDuration::from_mins(30);
const MAX_PROJECTS: usize = 40;
const BACK_REFERENCES: [&str; 6] = ["that", "it", "this", "them", "those", "there"];
const BACK_PHRASES: [&str; 7] = ["the response", "the reply", "the result", "the answer", "what you said", "what it said", "the last one"];

#[derive(Debug, Clone, PartialEq)]
pub struct Finished {
    pub project: String,
    pub session: String,
    pub at: Timestamp,
}

/// What Jharoka last told the user about, kept in memory only so "that", "it" and "the response"
/// can be turned into a project and a conversation.
#[derive(Debug, Default)]
pub struct Memory {
    last: Option<Finished>,
    by_project: HashMap<String, Finished>,
}

impl Memory {
    pub fn record(&mut self, project: &str, session: &str, now: Timestamp) {
        if project.is_empty() {
            return;
        }
        let result = Finished { project: project.to_string(), session: session.to_string(), at: now };
        if self.by_project.len() >= MAX_PROJECTS && !self.by_project.contains_key(project) {
            self.by_project.retain(|_, r| now.duration_since(r.at) < FADE);
        }
        self.by_project.insert(project.to_string(), result.clone());
        self.last = Some(result);
    }

    pub fn clear(&mut self) {
        self.last = None;
        self.by_project.clear();
    }

    pub fn last(&self, now: Timestamp) -> Option<&Finished> {
        self.last.as_ref().filter(|r| now.duration_since(r.at) < FADE)
    }

    pub fn pipe_find(&self, project: Option<&str>, now: Timestamp) -> Option<Finished> {
        match project {
            Some(p) => self.for_project(p, now),
            None => self.last(now),
        }
        .cloned()
    }

    pub fn for_project(&self, project: &str, now: Timestamp) -> Option<&Finished> {
        self.by_project.get(project).filter(|r| now.duration_since(r.at) < FADE)
    }
}

/// Whether the words point back at something already said or shown ("do that", "now fix it", "the response").
pub fn refers_back(text: &str) -> bool {
    let lower = text.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    BACK_PHRASES.iter().any(|p| lower.contains(p)) || words.iter().take(6).any(|w| BACK_REFERENCES.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    #[test]
    fn the_last_result_is_remembered_and_fades() {
        let mut memory = Memory::default();
        memory.record("web", "s1", at("2026-12-18T10:00:00Z"));
        memory.record("api", "s2", at("2026-12-18T10:05:00Z"));
        assert_eq!(memory.last(at("2026-12-18T10:10:00Z")).map(|r| r.project.as_str()), Some("api"));
        assert_eq!(memory.for_project("web", at("2026-12-18T10:10:00Z")).map(|r| r.session.as_str()), Some("s1"));
        assert!(memory.last(at("2026-12-18T11:00:00Z")).is_none());
        assert!(memory.for_project("web", at("2026-12-18T11:00:00Z")).is_none());
    }

    #[test]
    fn words_that_point_back_are_recognised() {
        assert!(refers_back("do that"));
        assert!(refers_back("now add tests for it"));
        assert!(refers_back("the response you gave me from web portal, apply it"));
        assert!(!refers_back("fix the failing login test"));
        assert!(!refers_back("add dark mode to the settings page"));
    }
}
