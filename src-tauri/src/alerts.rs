//! Alerts AgentPulse works out itself: a session gone silent, cost budgets, plan limits and a
//! weekly digest. Each is off until the user turns it on. Pure; lib.rs runs it every 30 s,
//! remembers what was sent and holds everything back during quiet hours.

use crate::events::{Alert, AlertKind};
use crate::logs::{one_line, PlanLimit, Request};
use crate::settings::AlertSettings;
use crate::stats::SessionView;
use jiff::{SignedDuration, Timestamp, ToSpan, ZonedDateTime};
use std::collections::{HashMap, HashSet};

/// Silent this much longer than the threshold = left over from long ago, not worth a ping.
const STUCK_STALE: SignedDuration = SignedDuration::from_mins(60);
/// A gap longer than this between two requests is a break, not work (for the digest).
pub const BREAK_SECS: i64 = 10 * 60;
/// A limit that reset longer ago than this no longer gets a "ready to continue" ping.
const LIMIT_RESET_STALE: SignedDuration = SignedDuration::from_hours(12);

pub struct Input<'a> {
    /// Already deduped.
    pub requests: &'a [&'a Request],
    pub sessions: &'a [SessionView],
    pub limits: &'a [PlanLimit],
    pub titles: &'a HashMap<&'a str, &'a str>,
    pub now: &'a ZonedDateTime,
}

fn notice(title: String, body: String, project: &str, session: &str) -> Alert {
    Alert { kind: AlertKind::Notice, project: project.into(), title, body, session: session.into(), took_secs: None }
}

/// Alerts that are due, each with the key that stops it being sent twice.
pub fn due(s: &AlertSettings, i: &Input, sent: &HashSet<String>) -> Vec<(String, Alert)> {
    let mut out = Vec::new();
    stuck(s, i, &mut out);
    budgets(s, i, &mut out);
    limits(s, i, &mut out);
    limit_reset(i, &mut out);
    if s.weekly_digest {
        digest(i, &mut out);
    }
    out.retain(|(key, _)| !sent.contains(key));
    out
}

fn stuck(s: &AlertSettings, i: &Input, out: &mut Vec<(String, Alert)>) {
    if s.stuck_minutes == 0 {
        return;
    }
    let threshold = SignedDuration::from_mins(s.stuck_minutes as i64);
    for v in i.sessions.iter().filter(|v| v.state == "working") {
        // The newest sign of life: the session's log, the hook, or any of its sub-agents.
        let seen = [Some(&v.last_active), v.state_since.as_ref()]
            .into_iter()
            .chain(v.agents.iter().map(|a| a.last_active.as_ref()))
            .filter_map(|t| t?.parse::<Timestamp>().ok())
            .max();
        let Some(seen) = seen else { continue };
        let silent = i.now.timestamp().duration_since(seen);
        if silent < threshold || silent > threshold + STUCK_STALE {
            continue;
        }
        let title = format!("{} may be stuck: {}", v.provider.label(), v.project);
        let body = format!("Working, but nothing new for {} min. It may be a long command or a hidden prompt.", silent.as_secs() / 60);
        out.push((format!("stuck:{}:{seen}", v.id), notice(title, body, &v.project, &v.id)));
    }
}

fn budgets(s: &AlertSettings, i: &Input, out: &mut Vec<(String, Alert)>) {
    if s.daily_budget <= 0.0 && s.monthly_budget <= 0.0 && s.project_budget <= 0.0 {
        return;
    }
    let today = i.now.date();
    let (mut day, mut month) = (0.0, 0.0);
    let mut projects: HashMap<&str, f64> = HashMap::new();
    for r in i.requests {
        let date = r.ts.to_zoned_datetime(i.now.time_zone().clone()).date();
        let cost = r.cost.unwrap_or(0.0);
        if date.first_of_month() == today.first_of_month() {
            month += cost;
        }
        if date == today {
            day += cost;
            *projects.entry(&r.project).or_default() += cost;
        }
    }
    let mut check = |key: String, what: String, project: &str, spent: f64, budget: f64| {
        if budget > 0.0 && spent >= budget {
            let body = format!("About ${spent:.2} spent, over your ${budget:.2} budget (estimate at API prices).");
            out.push((format!("{key}:{budget}"), notice(format!("Budget passed: {what}"), body, project, "")));
        }
    };
    check(format!("budget-day:{today}"), "today".into(), "", day, s.daily_budget);
    check(format!("budget-month:{}-{}", today.year(), today.month()), "this month".into(), "", month, s.monthly_budget);
    for (name, spent) in projects {
        check(format!("budget-project:{today}:{name}"), format!("{name} today"), name, spent, s.project_budget);
    }
}

fn limits(s: &AlertSettings, i: &Input, out: &mut Vec<(String, Alert)>) {
    if s.limit_percent == 0 {
        return;
    }
    for l in i.limits.iter().filter(|l| l.used_percent >= f64::from(s.limit_percent)) {
        let agent = l.provider.label();
        // One per window: to the hour, so a reset time that wobbles by seconds doesn't repeat it.
        let window = l.resets_at.as_deref().and_then(|t| t.get(..13)).map_or_else(|| i.now.date().to_string(), String::from);
        let title = format!("{agent} {} limit at {:.0}%", l.window.to_lowercase(), l.used_percent);
        let body = if l.estimate { "Estimate from this computer's usage." } else { "As last reported by the agent." };
        out.push((format!("limit:{agent}:{}:{window}:{}", l.window, s.limit_percent), notice(title, body.into(), "", "")));
    }
}

/// A session stopped by a usage limit whose window is now over: tell the user it can go on.
/// Always on: the user got "limit reached" for this very session, so this is the follow-up.
fn limit_reset(i: &Input, out: &mut Vec<(String, Alert)>) {
    for v in i.sessions {
        let Some(l) = v.limit.as_ref().filter(|l| l.reset) else { continue };
        let Some(at) = l.resets_at.as_deref().and_then(|t| t.parse::<Timestamp>().ok()) else { continue };
        if i.now.timestamp().duration_since(at) > LIMIT_RESET_STALE {
            continue; // over long ago; nobody is waiting for it
        }
        let title = format!("{} limit has reset: {}", v.provider.label(), v.project);
        out.push((format!("limit-reset:{}:{at}", v.id), notice(title, "Open Jharoka and press Continue to pick up where it stopped.".into(), &v.project, &v.id)));
    }
}

/// Time spent between these moments (Unix seconds), breaks left out.
pub fn active_secs(times: &mut [i64]) -> i64 {
    times.sort_unstable();
    times.windows(2).map(|w| w[1] - w[0]).filter(|gap| *gap <= BREAK_SECS).sum()
}

/// Last week (Monday to Sunday), sent once at the first chance in the new week.
fn digest(i: &Input, out: &mut Vec<(String, Alert)>) {
    let today = i.now.date();
    let Ok(monday) = today.checked_sub(i64::from(today.weekday().to_monday_zero_offset()).days()) else { return };
    let Ok(from) = monday.checked_sub(7.days()) else { return };
    let mut cost = 0.0;
    let mut projects: HashMap<&str, f64> = HashMap::new();
    let mut sessions: HashMap<&str, Vec<i64>> = HashMap::new();
    for r in i.requests {
        let date = r.ts.to_zoned_datetime(i.now.time_zone().clone()).date();
        if date >= from && date < monday {
            cost += r.cost.unwrap_or(0.0);
            *projects.entry(&r.project).or_default() += r.cost.unwrap_or(0.0);
            sessions.entry(&r.session).or_default().push(r.ts.as_second());
        }
    }
    if sessions.is_empty() {
        return;
    }
    let mut top: Vec<_> = projects.into_iter().collect();
    top.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
    let top: Vec<String> = top.iter().take(3).map(|(name, c)| format!("{name} ${c:.2}")).collect();
    let mut longest: Vec<(i64, &str)> = sessions
        .iter_mut()
        .map(|(id, times)| {
            (active_secs(times), *id)
        })
        .collect();
    longest.sort_by(|a, b| b.cmp(a));
    let longest: Vec<String> = longest
        .iter()
        .take(2)
        .map(|(secs, id)| format!("{} ({}h {}m)", one_line(i.titles.get(id).copied().unwrap_or("Untitled session"), 60), secs / 3600, secs % 3600 / 60))
        .collect();
    let body = format!("About ${cost:.2} across {} sessions.\nTop: {}\nLongest: {}", sessions.len(), top.join(", "), longest.join(", "));
    out.push((format!("digest:{from}"), notice("Your week with coding agents".into(), body, "", "")));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logs::Provider;
    use jiff::tz::TimeZone;

    fn at(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    fn req(session: &str, project: &str, ts: &str, cost: f64) -> Request {
        Request { provider: Provider::Claude, key: None, ts: at(ts), session: session.into(), project: project.into(), model: "m".into(), tokens: 0, output: 0, cost: Some(cost), cache_saved: 0.0, ai_credits: None }
    }

    fn run(s: &AlertSettings, requests: &[Request], sessions: &[SessionView], limits: &[PlanLimit], sent: &HashSet<String>) -> Vec<(String, Alert)> {
        // A Tuesday.
        let now = at("2026-06-16T12:00:00Z").to_zoned_datetime(TimeZone::UTC);
        let requests: Vec<&Request> = requests.iter().collect();
        let titles = HashMap::from([("a", "Fix login")]);
        due(s, &Input { requests: &requests, sessions, limits, titles: &titles, now: &now }, sent)
    }

    #[test]
    fn nothing_when_everything_is_off() {
        let r = [req("a", "p", "2026-06-16T10:00:00Z", 999.0)];
        assert!(run(&AlertSettings::default(), &r, &[], &[], &HashSet::new()).is_empty());
    }

    #[test]
    fn budgets_count_today_and_this_month_once() {
        let r = [req("a", "web", "2026-06-16T10:00:00Z", 6.0), req("b", "api", "2026-06-02T10:00:00Z", 20.0), req("c", "web", "2026-05-31T10:00:00Z", 500.0)];
        let s = AlertSettings { daily_budget: 5.0, monthly_budget: 25.0, project_budget: 6.0, ..Default::default() };
        let got = run(&s, &r, &[], &[], &HashSet::new());
        let titles: Vec<_> = got.iter().map(|(_, a)| a.title.as_str()).collect();
        assert_eq!(titles, ["Budget passed: today", "Budget passed: this month", "Budget passed: web today"]);
        let sent = got.into_iter().map(|(k, _)| k).collect();
        assert!(run(&s, &r, &[], &[], &sent).is_empty());
    }

    #[test]
    fn a_reset_limit_pings_once_and_not_when_it_is_old_or_still_closed() {
        let v = |reset: &str, done: bool| SessionView {
            id: "s".into(), title: String::new(), project: "web".into(), state: "needs_you", message: String::new(), started: "x".into(), last_active: "x".into(),
            state_since: None, cost: 0.0, requests: 1, ai_credits: None, model: String::new(), entrypoint: String::new(), provider: Provider::Claude, agents: vec![], agents_running: 0, agents_total: 0, background: vec![], has_terminal: false, muted: None, closed: None, can_stop: false,
            limit: Some(crate::stats::LimitView { kind: "five_hour".into(), resets_at: Some(reset.into()), reset: done }),
            context_pct: None,
        };
        let fresh = [v("2026-06-16T11:00:00Z", true)];
        let got = run(&AlertSettings::default(), &[], &fresh, &[], &HashSet::new());
        assert_eq!(got.len(), 1);
        assert!(got[0].1.title.contains("limit has reset"));
        let sent = got.into_iter().map(|(k, _)| k).collect();
        assert!(run(&AlertSettings::default(), &[], &fresh, &[], &sent).is_empty());
        assert!(run(&AlertSettings::default(), &[], &[v("2026-06-16T13:00:00Z", false)], &[], &HashSet::new()).is_empty());
        assert!(run(&AlertSettings::default(), &[], &[v("2026-06-15T10:00:00Z", true)], &[], &HashSet::new()).is_empty());
    }

    #[test]
    fn stuck_only_for_silent_working_sessions() {
        let view = |id: &str, state: &'static str, last: &str| SessionView {
            id: id.into(), title: String::new(), project: "web".into(), state, message: String::new(), started: last.into(), last_active: last.into(),
            state_since: None, cost: 0.0, requests: 1, ai_credits: None, model: String::new(), entrypoint: String::new(), provider: Provider::Claude, agents: vec![], agents_running: 0, agents_total: 0, background: vec![], has_terminal: false, muted: None, closed: None, can_stop: false, limit: None,
            context_pct: None,
        };
        let sessions = [
            view("silent", "working", "2026-06-16T11:30:00Z"),
            view("busy", "working", "2026-06-16T11:59:00Z"),
            view("done", "done", "2026-06-16T11:30:00Z"),
            view("ancient", "working", "2026-06-16T02:00:00Z"),
        ];
        let s = AlertSettings { stuck_minutes: 10, ..Default::default() };
        let got = run(&s, &[], &sessions, &[], &HashSet::new());
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].1.session, "silent");
        assert!(got[0].1.body.contains("30 min"));
    }

    #[test]
    fn plan_limit_once_per_window() {
        let limit = |pct, resets: &str| PlanLimit { provider: Provider::Claude, window: "5-hour".into(), used_percent: pct, resets_at: Some(resets.into()), detail: None, as_of: None, estimate: false };
        let s = AlertSettings { limit_percent: 80, ..Default::default() };
        assert!(run(&s, &[], &[], &[limit(79.0, "2026-06-16T15:00:00Z")], &HashSet::new()).is_empty());
        let got = run(&s, &[], &[], &[limit(81.0, "2026-06-16T15:00:00Z")], &HashSet::new());
        assert_eq!(got[0].1.title, "Claude Code 5-hour limit at 81%");
        let sent: HashSet<String> = got.into_iter().map(|(k, _)| k).collect();
        assert!(run(&s, &[], &[], &[limit(90.0, "2026-06-16T15:00:09Z")], &sent).is_empty());
        assert_eq!(run(&s, &[], &[], &[limit(85.0, "2026-06-16T20:00:00Z")], &sent).len(), 1);
    }

    #[test]
    fn digest_covers_last_week_only() {
        let r = [
            req("a", "web", "2026-06-08T10:00:00Z", 2.0),
            req("a", "web", "2026-06-08T10:05:00Z", 1.0),
            req("a", "web", "2026-06-08T15:00:00Z", 0.0), // after a break: not counted as work
            req("b", "api", "2026-06-14T23:00:00Z", 1.0),
            req("c", "web", "2026-06-15T01:00:00Z", 50.0), // this week
        ];
        let s = AlertSettings { weekly_digest: true, ..Default::default() };
        let got = run(&s, &r, &[], &[], &HashSet::new());
        assert_eq!(got[0].0, "digest:2026-06-08");
        assert_eq!(got[0].1.body, "About $4.00 across 2 sessions.\nTop: web $3.00, api $1.00\nLongest: Fix login (0h 5m), Untitled session (0h 0m)");
    }
}
