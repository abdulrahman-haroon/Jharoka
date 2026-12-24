//! A day per project (cost, active time, files, how long finished replies waited for you) and
//! active sessions editing the same file. Pure: lib.rs reads the logs and passes the facts in.

use crate::alerts::{active_secs, BREAK_SECS};
use crate::logs::{Provider, Request};
use crate::transcript::Message;
use jiff::Timestamp;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// A longer pause between a reply and your next message means you were away, not that it waited.
const MAX_WAIT_SECS: i64 = 30 * 60;

/// What one session did on the day.
#[derive(Default)]
pub struct SessionFacts {
    pub id: String,
    pub title: String,
    pub provider: Provider,
    pub project: String,
    pub cost: f64,
    pub requests: u32,
    /// Request and message times (Unix seconds).
    pub times: Vec<i64>,
    pub messages: Vec<Message>,
    pub files: Vec<String>,
}

#[derive(Serialize, Debug)]
pub struct RecapSession {
    pub id: String,
    pub title: String,
    pub provider: Provider,
    pub cost: f64,
    pub active_secs: i64,
}

#[derive(Serialize, Debug, Default)]
pub struct RecapProject {
    pub name: String,
    pub cost: f64,
    pub requests: u32,
    pub active_secs: i64,
    pub waited_secs: i64,
    pub files: Vec<String>,
    pub sessions: Vec<RecapSession>,
}

#[derive(Serialize, Debug, Default)]
pub struct Recap {
    pub projects: Vec<RecapProject>,
    pub waited_secs: i64,
    /// How many replies were answered (within the cap).
    pub waits: usize,
}

/// This day's requests, per session.
pub fn sessions<'a>(requests: impl IntoIterator<Item = &'a Request>, from: Timestamp, to: Timestamp) -> HashMap<String, SessionFacts> {
    let mut out: HashMap<String, SessionFacts> = HashMap::new();
    for r in requests.into_iter().filter(|r| r.ts >= from && r.ts < to) {
        let s = out.entry(r.session.clone()).or_insert_with(|| SessionFacts {
            id: r.session.clone(),
            provider: r.provider,
            project: r.project.clone(),
            ..Default::default()
        });
        s.cost += r.cost.unwrap_or(0.0);
        s.requests += 1;
        s.times.push(r.ts.as_second());
    }
    out
}

/// (seconds waited, replies answered): from the agent's last message to your next one, for the
/// answers you sent between `from` and `to`.
fn waits(messages: &[Message], from: Timestamp, to: Timestamp) -> (i64, usize) {
    let (mut total, mut count, mut replied) = (0, 0, None::<Timestamp>);
    for m in messages {
        let Ok(at) = m.at.parse::<Timestamp>() else { continue };
        if m.role == "agent" {
            replied = Some(at);
        } else if let Some(r) = replied.take() {
            let gap = at.duration_since(r).as_secs();
            if at >= from && at < to && (0..=MAX_WAIT_SECS).contains(&gap) {
                total += gap;
                count += 1;
            }
        }
    }
    (total, count)
}

pub fn build(sessions: impl IntoIterator<Item = SessionFacts>, from: Timestamp, to: Timestamp) -> Recap {
    let mut out = Recap::default();
    let mut projects: BTreeMap<String, RecapProject> = BTreeMap::new();
    for mut s in sessions {
        s.times.extend(s.messages.iter().filter_map(|m| m.at.parse::<Timestamp>().ok()).filter(|t| *t >= from && *t < to).map(|t| t.as_second()));
        let active = active_secs(&mut s.times);
        let (waited, count) = waits(&s.messages, from, to);
        let p = projects.entry(s.project.clone()).or_insert_with(|| RecapProject { name: s.project.clone(), ..Default::default() });
        p.cost += s.cost;
        p.requests += s.requests;
        // shortcut: sessions running side by side add up, so this is agent time, not wall time
        p.active_secs += active;
        p.waited_secs += waited;
        p.files.extend(s.files);
        p.sessions.push(RecapSession { id: s.id, title: s.title, provider: s.provider, cost: s.cost, active_secs: active });
        out.waited_secs += waited;
        out.waits += count;
    }
    out.projects = projects.into_values().collect();
    for p in &mut out.projects {
        p.files.sort();
        p.files.dedup();
        p.sessions.sort_by(|a, b| b.active_secs.cmp(&a.active_secs).then(a.id.cmp(&b.id)));
    }
    out.projects.sort_by(|a, b| b.active_secs.cmp(&a.active_secs).then(b.cost.total_cmp(&a.cost)));
    out
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SpanKind {
    Work,
    Wait,
}

/// A stretch of a session's day, in Unix seconds.
#[derive(Serialize, Debug, PartialEq)]
pub struct Span {
    pub from: i64,
    pub to: i64,
    pub kind: SpanKind,
}

/// When the agent worked and when its finished reply waited for the next message. Longer gaps than
/// a normal break are left empty: nobody was working and you were away.
pub fn spans(prompts: &[i64], requests: &[i64]) -> Vec<Span> {
    let mut moments: Vec<(i64, bool)> = requests.iter().map(|t| (*t, false)).chain(prompts.iter().map(|t| (*t, true))).collect();
    moments.sort_unstable();
    let mut out: Vec<Span> = Vec::new();
    for pair in moments.windows(2) {
        let ((from, from_you), (to, to_you)) = (pair[0], pair[1]);
        let (kind, longest) = if to_you && !from_you { (SpanKind::Wait, MAX_WAIT_SECS) } else { (SpanKind::Work, BREAK_SECS) };
        if to == from || to - from > longest {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.kind == kind && last.to == from => last.to = to,
            _ => out.push(Span { from, to, kind }),
        }
    }
    out
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Collision {
    pub sessions: [String; 2],
    pub files: Vec<String>,
}

/// Pairs of sessions that edited a file in common. Windows paths differ only in case or slashes.
pub fn collisions(edits: &[(String, Vec<String>)]) -> Vec<Collision> {
    let key = |p: &str| if cfg!(windows) { p.replace('/', "\\").to_lowercase() } else { p.to_string() };
    let mut out = Vec::new();
    for (i, (a, files)) in edits.iter().enumerate() {
        for (b, others) in &edits[i + 1..] {
            let others: BTreeSet<String> = others.iter().map(|p| key(p)).collect();
            let both: Vec<String> = files.iter().filter(|p| others.contains(&key(p))).cloned().collect();
            if !both.is_empty() {
                out.push(Collision { sessions: [a.clone(), b.clone()], files: both });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn msg(role: &str, time: &str) -> Message {
        Message { role: role.into(), text: String::new(), at: format!("2026-06-15T{time}Z") }
    }

    #[test]
    fn waits_count_replies_answered_that_day_and_skip_long_breaks() {
        let m = [
            msg("you", "10:00:00"),
            msg("agent", "10:01:00"),
            msg("agent", "10:02:00"), // the last reply is where the wait starts
            msg("you", "10:05:00"),   // 3 min
            msg("you", "10:06:00"),   // no reply in between
            msg("agent", "10:07:00"),
            msg("you", "11:30:00"), // away
        ];
        assert_eq!(waits(&m, at("2026-06-15T00:00:00Z"), at("2026-06-16T00:00:00Z")), (180, 1));
        assert_eq!(waits(&m, at("2026-06-16T00:00:00Z"), at("2026-06-17T00:00:00Z")), (0, 0));
    }

    #[test]
    fn groups_a_day_by_project_busiest_first() {
        let facts = |id: &str, project: &str, times: &[&str], files: &[&str]| SessionFacts {
            id: id.into(),
            project: project.into(),
            cost: 1.0,
            times: times.iter().map(|t| at(&format!("2026-06-15T{t}Z")).as_second()).collect(),
            files: files.iter().map(|f| f.to_string()).collect(),
            ..Default::default()
        };
        let r = build(
            [facts("a", "web", &["10:00:00", "10:05:00"], &["x", "y"]), facts("b", "api", &["09:00:00"], &[]), facts("c", "web", &["12:00:00", "12:01:00"], &["y"])],
            at("2026-06-15T00:00:00Z"),
            at("2026-06-16T00:00:00Z"),
        );
        let web = &r.projects[0];
        assert_eq!((web.name.as_str(), web.cost, web.active_secs, web.sessions.len(), web.files.len()), ("web", 2.0, 360, 2, 2));
        assert_eq!(r.projects[1].name, "api");
    }

    #[test]
    fn spans_split_a_day_into_work_and_waiting() {
        let min = |m: i64| m * 60;
        let span = |from, to, kind| Span { from: min(from), to: min(to), kind };
        let prompts = [min(0), min(12), min(100)];
        let requests = [min(1), min(5), min(5), min(13), min(40), min(42)];
        assert_eq!(
            spans(&prompts, &requests),
            [
                span(0, 5, SpanKind::Work),
                span(5, 12, SpanKind::Wait),
                span(12, 13, SpanKind::Work),
                span(40, 42, SpanKind::Work), // 27 silent minutes before it, and nobody was there after
            ]
        );
        assert_eq!(spans(&[], &[min(3)]), []);
    }

    #[test]
    fn collisions_need_the_same_file_in_two_sessions() {
        let e = |id: &str, files: &[&str]| (id.to_string(), files.iter().map(|f| f.to_string()).collect::<Vec<_>>());
        let found = collisions(&[e("a", &["/w/one", "/w/two"]), e("b", &["/w/two"]), e("c", &["/w/three"])]);
        assert_eq!(found, [Collision { sessions: ["a".into(), "b".into()], files: vec!["/w/two".into()] }]);
    }
}
