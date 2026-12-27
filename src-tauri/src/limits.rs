//! Plan limits that don't come from session logs:
//! - Claude Code: the 5-hour / weekly / spend-limit usage it hands to its status-line command.
//!   Our `statusline.ps1` saves that object to `<app data>/claude-limits.json` (then runs the
//!   user's own status line). Real numbers, as of the last status-line update.
//! - Copilot: AI credits logged this calendar month (UTC) against the plan the user picked.
//!   An estimate: only this computer's Copilot CLI usage is counted.

use crate::logs::{PlanLimit, Provider, Request};
use jiff::{tz::TimeZone, Timestamp, ToSpan};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, PartialEq)]
pub struct StatusNote {
    pub seen_at: Option<String>,
    pub has_rate_limits: bool,
    pub fields: Vec<String>,
}

pub fn status_note(text: &str) -> Option<StatusNote> {
    let v = serde_json::from_str::<Value>(text).ok()?;
    let seen_at = v["ts"].as_str().and_then(|t| t.parse::<Timestamp>().ok()).map(|t| t.to_string());
    let fields = v["fields"]
        .as_array()
        .map(|a| a.iter().filter_map(|f| f.as_str()).filter(|f| f.len() <= 40).take(40).map(String::from).collect())
        .unwrap_or_default();
    Some(StatusNote { seen_at, has_rate_limits: v["has_rate_limits"].as_bool().unwrap_or(false), fields })
}

/// `{"ts": "...", "rate_limits": {five_hour, seven_day, spend_limit}}` → limits whose window
/// hasn't reset yet. Anything malformed is skipped.
pub fn claude(snapshot: &str, now: Timestamp) -> Vec<PlanLimit> {
    let Ok(v) = serde_json::from_str::<Value>(snapshot) else { return vec![] };
    let as_of = v["ts"].as_str().and_then(|t| t.parse::<Timestamp>().ok()).map(|t| t.to_string());
    let r = &v["rate_limits"];
    let mut out = Vec::new();
    for (key, label) in [("five_hour", "5-hour"), ("seven_day", "Weekly"), ("spend_limit", "Spend")] {
        let w = &r[key];
        let Some(used) = w["used_percentage"].as_f64().filter(|u| u.is_finite()) else { continue };
        let resets = w["resets_at"].as_i64().and_then(|s| Timestamp::from_second(s).ok());
        if resets.is_some_and(|t| t <= now) {
            continue; // a new window started; its usage is unknown until Claude Code reports again
        }
        let window = match (key, w["period"].as_str()) {
            ("spend_limit", Some(p @ ("daily" | "weekly" | "monthly"))) => format!("{}{} spend", p[..1].to_uppercase(), &p[1..]),
            _ => label.to_string(),
        };
        let detail = match (w["used_usd"].as_f64(), w["limit_usd"].as_f64()) {
            (Some(u), Some(l)) if key == "spend_limit" && u.is_finite() && l.is_finite() => Some(format!("${} of ${}", thousands(u), thousands(l))),
            _ => None,
        };
        out.push(PlanLimit {
            provider: Provider::Claude,
            window,
            used_percent: used.clamp(0.0, 100.0),
            resets_at: resets.map(|t| t.to_string()),
            detail,
            as_of: as_of.clone(),
            estimate: false,
        });
    }
    out
}

/// Claude's own "limit reached" messages beat any number from the status line or an estimate while
/// their window is still open: that window is at 100%, and the log says when it resets.
pub fn apply_hits<'a>(limits: &mut Vec<PlanLimit>, hits: impl Iterator<Item = &'a crate::logs::LimitHit>, now: Timestamp) {
    let mut newest: Vec<&crate::logs::LimitHit> = Vec::new();
    for h in hits.filter(|h| h.resets_at.is_some_and(|t| t > now)) {
        match newest.iter_mut().find(|n| n.kind == h.kind) {
            Some(slot) if h.at > slot.at => *slot = h,
            Some(_) => {}
            None => newest.push(h),
        }
    }
    for h in newest {
        let window = match h.kind.as_str() {
            "five_hour" => "5-hour",
            "seven_day" => "Weekly",
            _ => continue,
        };
        let limit = PlanLimit {
            provider: Provider::Claude,
            window: window.into(),
            used_percent: 100.0,
            resets_at: h.resets_at.map(|t| t.to_string()),
            detail: Some("Limit reached".into()),
            as_of: Some(h.at.to_string()),
            estimate: false,
        };
        match limits.iter_mut().find(|l| l.provider == Provider::Claude && l.window == window) {
            Some(slot) => *slot = limit,
            None => limits.push(limit),
        }
    }
}

/// One limit per agent and window: when two sources report the same one, the later in the list wins
/// (the status line is added after the logs, so its number is the newer).
fn read_at(l: &PlanLimit) -> Option<Timestamp> {
    l.as_of.as_deref().and_then(|t| t.parse().ok())
}

pub fn one_per_window(limits: Vec<PlanLimit>) -> Vec<PlanLimit> {
    let mut out: Vec<PlanLimit> = Vec::new();
    for l in limits {
        match out.iter_mut().find(|o| o.provider == l.provider && o.window == l.window) {
            Some(slot) if read_at(&l) >= read_at(slot) => *slot = l,
            Some(_) => {}
            None => out.push(l),
        }
    }
    out
}

const SESSION_MINUTES: i64 = 300;
const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

fn percent_used(rest: &str) -> Option<f64> {
    let head = rest.split_once("% used")?.0.trim_end();
    head.rsplit(|c: char| !(c.is_ascii_digit() || c == '.')).next()?.parse().ok().filter(|p: &f64| p.is_finite())
}

fn elapsed_minutes(text: &str) -> Option<i64> {
    let mut total = 0;
    let mut seen = false;
    for part in text.split_whitespace() {
        let (n, unit) = part.split_at(part.len().checked_sub(1)?);
        let n: i64 = n.parse().ok()?;
        total += match unit {
            "h" => n * 60,
            "m" => n,
            _ => return None,
        };
        seen = true;
    }
    seen.then_some(total)
}

fn session_reset(rest: &str, now: Timestamp) -> Option<Timestamp> {
    let elapsed = elapsed_minutes(rest.split('·').map(str::trim).find_map(|s| s.strip_suffix("of 5h"))?.trim())?;
    (0..=SESSION_MINUTES).contains(&elapsed).then(|| now + jiff::SignedDuration::from_secs((SESSION_MINUTES - elapsed) * 60))
}

fn week_reset(rest: &str, now: Timestamp) -> Option<Timestamp> {
    let after = rest.split_once("resets ")?.1.trim();
    let (when, zone) = after.split_once(" (")?;
    let zone = zone.strip_suffix(')')?;
    let (date, time) = when.split_once(", ")?;
    let (stated, time) = match time.split_once(", ") {
        Some((year, clock)) => (Some(year.trim().parse::<i16>().ok()?), clock),
        None => (None, time),
    };
    let (month, day) = date.split_once(' ')?;
    let month = MONTHS.iter().position(|m| month.to_ascii_lowercase().starts_with(m))? as i8 + 1;
    let day: i8 = day.trim().parse().ok()?;
    let lower = time.trim().to_ascii_lowercase();
    let (clock, pm) = lower.strip_suffix("pm").map(|c| (c, true)).or_else(|| lower.strip_suffix("am").map(|c| (c, false)))?;
    let (hour, minute) = clock.split_once(':').map_or((clock, "0"), |(h, m)| (h, m));
    let (hour, minute): (i8, i8) = (hour.trim().parse().ok()?, minute.parse().ok()?);
    if !(1..=12).contains(&hour) {
        return None;
    }
    let hour = hour % 12 + if pm { 12 } else { 0 };
    let tz = TimeZone::get(zone).ok()?;
    let year = now.to_zoned_datetime(tz.clone()).year();
    let at = |y: i16| jiff::civil::DateTime::new(y, month, day, hour, minute, 0, 0).ok()?.to_zoned_datetime(tz.clone()).ok().map(|z| z.timestamp());
    if let Some(year) = stated {
        return at(year);
    }
    let this = at(year)?;
    Some(if this < now - jiff::SignedDuration::from_secs(2 * 24 * 3600) { at(year + 1)? } else { this })
}

pub fn usage_snapshot(text: &str, at: Timestamp) -> String {
    serde_json::json!({ "at": at.to_string(), "text": text }).to_string()
}

pub fn usage_from_snapshot(snapshot: &str) -> Vec<PlanLimit> {
    let Ok(v) = serde_json::from_str::<Value>(snapshot) else { return vec![] };
    match (v["at"].as_str().and_then(|t| t.parse::<Timestamp>().ok()), v["text"].as_str()) {
        (Some(at), Some(text)) => claude_usage(text, at),
        _ => vec![],
    }
}

pub fn usage_result(json: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(json).map_err(|_| "Claude Code's answer couldn't be read.".to_string())?;
    let free = v["total_cost_usd"].as_f64() == Some(0.0) && v["num_turns"].as_u64() == Some(0);
    if v["is_error"] == true || !free {
        return Err("This version of Claude Code doesn't report usage without a model call, so it was not used.".into());
    }
    v["result"].as_str().map(|t| t.chars().take(4000).collect()).ok_or_else(|| "Claude Code gave no usage text.".into())
}

pub fn claude_usage(text: &str, now: Timestamp) -> Vec<PlanLimit> {
    text.lines()
        .map(str::trim)
        .filter_map(|line| {
            let (window, rest) = line.strip_prefix("Current session:").map(|r| ("5-hour", r)).or_else(|| line.strip_prefix("Current week (all models):").map(|r| ("Weekly", r)))?;
            let used = percent_used(rest)?;
            let resets = if window == "5-hour" { session_reset(rest, now) } else { week_reset(rest, now) };
            Some(PlanLimit { provider: Provider::Claude, window: window.into(), used_percent: used.clamp(0.0, 100.0), resets_at: resets.map(|t| t.to_string()), detail: None, as_of: Some(now.to_string()), estimate: false })
        })
        .collect()
}

const HOUR: i64 = 3600;
const DAY: i64 = 24 * HOUR;
const WEEK: i64 = 7 * DAY;
const MIN_BLOCKS: usize = 3;
const MIN_HISTORY_DAYS: i64 = 14;

/// What the user read off Claude's own usage screen, turned into dollar budgets by
/// `calibrate`. Zero means "not calibrated".
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Calibration {
    pub five_hour_usd: f64,
    pub weekly_usd: f64,
    pub week_reset: Option<Timestamp>,
}

fn claude_spend<'a>(requests: impl Iterator<Item = &'a Request>) -> Vec<(i64, f64)> {
    let mut spend: Vec<(i64, f64)> = requests.filter(|r| r.provider == Provider::Claude).filter_map(|r| Some((r.ts.as_second(), r.cost?))).collect();
    spend.sort_by_key(|(t, _)| *t);
    spend
}

/// Claude's 5-hour windows as ccusage draws them: a block starts at the hour of its first request.
fn blocks(spend: &[(i64, f64)]) -> Vec<(i64, f64)> {
    let mut blocks: Vec<(i64, f64)> = Vec::new();
    let mut last = i64::MIN;
    for &(t, cost) in spend {
        match blocks.last_mut() {
            Some((start, total)) if t < *start + 5 * HOUR && t - last < 5 * HOUR => *total += cost,
            _ => blocks.push((t - t.rem_euclid(HOUR), cost)),
        }
        last = t;
    }
    blocks
}

fn week_window(now: i64, reset: Option<Timestamp>) -> (i64, i64) {
    match reset {
        Some(r) => {
            let r = r.as_second();
            let end = r + ((now - r).div_euclid(WEEK) + 1) * WEEK;
            (end - WEEK, end)
        }
        None => (now - WEEK, (now.div_euclid(DAY) + 1) * DAY),
    }
}

/// Dollars spent in the current 5-hour block and the current week.
pub fn claude_used<'a>(requests: impl Iterator<Item = &'a Request>, week_reset: Option<Timestamp>, now: Timestamp) -> (f64, f64) {
    let now = now.as_second();
    let spend = claude_spend(requests);
    let five = blocks(&spend).last().filter(|b| b.0 + 5 * HOUR > now).map_or(0.0, |b| b.1);
    let (start, _) = week_window(now, week_reset);
    (five, spend.iter().filter(|(t, _)| *t >= start && *t <= now).map(|(_, c)| c).sum())
}

/// Claude usage for sessions that never reach the status line (the VS Code extension). Anthropic
/// publishes no token budget, so a percentage needs a yardstick: the dollar budgets the user
/// calibrated against Claude's own usage screen, or, before that, their busiest 5-hour block and
/// week on this computer. Always an estimate.
pub fn claude_estimate<'a>(requests: impl Iterator<Item = &'a Request>, cal: &Calibration, now: Timestamp) -> Vec<PlanLimit> {
    let now = now.as_second();
    let spend = claude_spend(requests);
    let Some(&(first, _)) = spend.first() else { return vec![] };
    let mut out = Vec::new();

    let blocks = blocks(&spend);
    if let Some(&(start, used)) = blocks.last().filter(|b| b.0 + 5 * HOUR > now) {
        let busiest = blocks.iter().map(|b| b.1).fold(0.0, f64::max);
        let budget = if cal.five_hour_usd > 0.0 { Some((cal.five_hour_usd, true)) } else if blocks.len() >= MIN_BLOCKS && busiest > 0.0 { Some((busiest, false)) } else { None };
        if let Some((budget, calibrated)) = budget {
            out.push(estimate_limit("5-hour", used, budget, calibrated, start + 5 * HOUR));
        }
    }

    let (start, end) = week_window(now, cal.week_reset.filter(|_| cal.weekly_usd > 0.0));
    if cal.weekly_usd > 0.0 {
        let used = spend.iter().filter(|(t, _)| *t >= start && *t <= now).map(|(_, c)| c).sum();
        out.push(estimate_limit("Weekly", used, cal.weekly_usd, true, end));
    } else if now - first >= MIN_HISTORY_DAYS * DAY {
        let day = |t: i64| t.div_euclid(DAY);
        let mut per_day = std::collections::BTreeMap::<i64, f64>::new();
        for &(t, cost) in &spend {
            *per_day.entry(day(t)).or_default() += cost;
        }
        let week = |end: i64| per_day.range(end - 6..=end).map(|(_, c)| c).sum::<f64>();
        let busiest = per_day.keys().map(|&d| week(d)).fold(0.0, f64::max);
        if busiest > 0.0 {
            out.push(estimate_limit("Weekly", week(day(now)), busiest, false, end));
        }
    }
    out
}

fn estimate_limit(window: &str, used: f64, budget: f64, calibrated: bool, resets: i64) -> PlanLimit {
    PlanLimit {
        provider: Provider::Claude,
        window: window.into(),
        used_percent: (used / budget * 100.0).clamp(0.0, 100.0),
        resets_at: Timestamp::from_second(resets).ok().map(|t| t.to_string()),
        detail: Some(if calibrated { format!("${} of a ~${} budget", thousands(used), thousands(budget)) } else { format!("${} of your busiest ${}", thousands(used), thousands(budget)) }),
        as_of: None,
        estimate: true,
    }
}

/// Copilot's monthly AI credits (reset 00:00 UTC on the 1st) used so far vs. the plan allowance.
pub fn copilot<'a>(requests: impl Iterator<Item = &'a Request>, allowance: u64, now: Timestamp) -> Option<PlanLimit> {
    if allowance == 0 {
        return None;
    }
    let today = now.to_zoned_datetime(TimeZone::UTC).date();
    let start = today.first_of_month().to_zoned_datetime(TimeZone::UTC).ok()?;
    let next = start.checked_add(1.month()).ok()?;
    let (start, next) = (start.timestamp(), next.timestamp());
    let used: f64 = requests.filter(|r| r.provider == Provider::Copilot && r.ts >= start && r.ts < next).filter_map(|r| r.ai_credits).sum();
    Some(PlanLimit {
        provider: Provider::Copilot,
        window: "Monthly credits".into(),
        used_percent: (used / allowance as f64 * 100.0).clamp(0.0, 100.0),
        resets_at: Some(next.to_string()),
        detail: Some(format!("{} of {} credits", thousands(used), thousands(allowance as f64))),
        as_of: None,
        estimate: true,
    })
}

/// 7000.4 → "7,000".
fn thousands(v: f64) -> String {
    let n = v.max(0.0).round() as u64;
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ts(s: &str) -> Timestamp {
        s.parse().unwrap()
    }

    #[test]
    fn a_limit_message_pins_its_window_at_100_until_it_resets() {
        use crate::logs::LimitHit;
        let now: Timestamp = "2026-06-15T12:00:00Z".parse().unwrap();
        let reset: Timestamp = "2026-06-15T14:00:00Z".parse().unwrap();
        let hit = LimitHit { at: now, resets_at: Some(reset), kind: "five_hour".into() };
        let mut l = vec![PlanLimit { provider: Provider::Claude, window: "5-hour".into(), used_percent: 66.0, resets_at: None, detail: None, as_of: None, estimate: true }];
        apply_hits(&mut l, [&hit].into_iter(), now);
        assert_eq!((l.len(), l[0].used_percent, l[0].estimate), (1, 100.0, false));
        assert_eq!(l[0].resets_at.as_deref(), Some("2026-06-15T14:00:00Z"));
        let mut after = vec![];
        apply_hits(&mut after, [&hit].into_iter(), reset); // window over: nothing is pinned
        assert!(after.is_empty());
    }

    #[test]
    fn status_note_reads_the_wrapper_file_and_ignores_junk() {
        let n = status_note(r#"{"ts":"2026-06-15T11:00:00Z","has_rate_limits":false,"fields":["model","cwd"]}"#).unwrap();
        assert!(!n.has_rate_limits && n.seen_at.is_some());
        assert_eq!(n.fields, vec!["model", "cwd"]);
        assert!(status_note("not json").is_none());
        let sparse = status_note("{}").unwrap();
        assert!(sparse.seen_at.is_none() && sparse.fields.is_empty() && !sparse.has_rate_limits);
        let many = format!(r#"{{"fields":[{}]}}"#, (0..100).map(|i| format!("\"f{i}\"")).collect::<Vec<_>>().join(","));
        assert_eq!(status_note(&many).unwrap().fields.len(), 40);
    }

    #[test]
    fn claude_reads_windows_and_drops_reset_ones() {
        // 2026-06-15T12:00Z = 1781524800
        let snap = r#"{"ts":"2026-06-15T11:00:00Z","rate_limits":{
            "five_hour":{"used_percentage":23.5,"resets_at":1781524700},
            "seven_day":{"used_percentage":41.2,"resets_at":1781956800},
            "spend_limit":{"used_percentage":120,"resets_at":1782000000,"used_usd":6012.4,"limit_usd":5000,"period":"monthly"}}}"#;
        let l = claude(snap, ts("2026-06-15T12:00:00Z"));
        let got: Vec<_> = l.iter().map(|l| (l.window.as_str(), l.used_percent, l.detail.as_deref())).collect();
        // five_hour reset 100 s ago → gone; spend over 100 % is shown full, details say by how much
        assert_eq!(got, [("Weekly", 41.2, None), ("Monthly spend", 100.0, Some("$6,012 of $5,000"))]);
        assert!(l.iter().all(|l| l.provider == Provider::Claude && !l.estimate && l.as_of.as_deref() == Some("2026-06-15T11:00:00Z")));
    }

    #[test]
    fn claude_tolerates_missing_and_bad_input() {
        let now = ts("2026-06-15T12:00:00Z");
        assert!(claude("not json", now).is_empty());
        assert!(claude(r#"{"rate_limits":null}"#, now).is_empty());
        let l = claude(r#"{"rate_limits":{"five_hour":{"used_percentage":"x"},"seven_day":{"used_percentage":5}}}"#, now);
        assert_eq!((l.len(), l[0].window.as_str(), l[0].resets_at.is_none()), (1, "Weekly", true));
    }

    #[test]
    fn copilot_counts_this_utc_month_only() {
        let r = |provider, at: &str, ai_credits| Request {
            provider,
            key: None,
            ts: ts(at),
            session: "s".into(),
            project: "p".into(),
            model: "m".into(),
            tokens: 0,
            output: 0,
            cost: None,
            cache_saved: 0.0,
            ai_credits: Some(ai_credits),
        };
        let reqs = [
            r(Provider::Copilot, "2026-05-31T23:59:59Z", 9_000.0), // last month
            r(Provider::Copilot, "2026-06-01T00:00:00Z", 1_000.0),
            r(Provider::Copilot, "2026-06-15T11:00:00Z", 2_500.0),
            r(Provider::Claude, "2026-06-15T11:00:00Z", 500.0),
        ];
        let l = copilot(reqs.iter(), 7_000, ts("2026-06-15T12:00:00Z")).unwrap();
        assert_eq!(l.used_percent, 50.0);
        assert_eq!(l.detail.as_deref(), Some("3,500 of 7,000 credits"));
        assert_eq!(l.resets_at.as_deref(), Some("2026-07-01T00:00:00Z"));
        assert!(l.estimate);
        assert!(copilot(reqs.iter(), 0, ts("2026-06-15T12:00:00Z")).is_none());
    }

    fn req(at: &str, cost: f64) -> Request {
        Request { provider: Provider::Claude, key: None, ts: ts(at), session: "s".into(), project: "p".into(), model: "m".into(), tokens: 0, output: 0, cost: Some(cost), cache_saved: 0.0, ai_credits: None }
    }

    #[test]
    fn claude_estimate_compares_with_your_busiest_block() {
        let reqs = [req("2026-05-01T08:10:00Z", 40.0), req("2026-05-20T09:00:00Z", 10.0), req("2026-06-14T09:30:00Z", 5.0), req("2026-06-14T10:40:00Z", 5.0)];
        let none = Calibration::default();
        let l = claude_estimate(reqs.iter(), &none, ts("2026-06-14T11:00:00Z"));
        let five = l.iter().find(|l| l.window == "5-hour").unwrap();
        assert_eq!((five.used_percent, five.estimate), (25.0, true));
        assert_eq!(five.resets_at.as_deref(), Some("2026-06-14T14:00:00Z"));
        assert!(l.iter().any(|l| l.window == "Weekly" && l.used_percent == 25.0));
        assert!(claude_estimate(reqs.iter(), &none, ts("2026-06-15T00:00:00Z")).iter().all(|l| l.window != "5-hour"));
        assert!(claude_estimate(reqs[..2].iter(), &none, ts("2026-05-20T10:00:00Z")).iter().all(|l| l.window != "5-hour"));
        assert!(claude_estimate(reqs[..2].iter(), &none, ts("2026-05-10T10:00:00Z")).is_empty());
    }

    #[test]
    fn calibrated_budgets_and_the_week_that_resets_on_the_users_day() {
        let reqs = [req("2026-06-08T10:00:00Z", 50.0), req("2026-06-12T10:00:00Z", 20.0), req("2026-06-14T09:30:00Z", 11.0)];
        let now = ts("2026-06-14T11:00:00Z");
        let (five, week) = claude_used(reqs.iter(), Some(ts("2026-06-11T18:00:00Z")), now);
        assert_eq!((five, week), (11.0, 31.0));
        let cal = Calibration { five_hour_usd: 25.0, weekly_usd: 620.0, week_reset: Some(ts("2026-06-11T18:00:00Z")) };
        let l = claude_estimate(reqs.iter(), &cal, now);
        assert_eq!(l[0].used_percent, 44.0);
        assert_eq!(l[0].detail.as_deref(), Some("$11 of a ~$25 budget"));
        assert_eq!(l[1].used_percent, 5.0);
        assert_eq!(l[1].resets_at.as_deref(), Some("2026-06-18T18:00:00Z"));
    }

    const USAGE: &str = "You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 46% used · 3h 57m of 5h · resets Dec 22, 12am (Europe/London)\nCurrent week (all models): 48% used · day 3 of 7 · resets Dec 25, 11pm (Europe/London)\n\nWhat's contributing to your usage?\nLast 24h · 700 requests · 22 sessions\n  83%  Start fresh when you switch tasks";

    #[test]
    fn a_weekly_reset_in_the_next_year_states_its_year() {
        let now = "2026-12-27T12:00:00Z".parse().unwrap();
        let l = claude_usage("Current week (all models): 19% used · day 2 of 7 · resets Jan 1, 2027, 11pm (Europe/London)", now);
        assert_eq!(l[0].resets_at.as_deref(), Some("2027-01-01T23:00:00Z"));
    }

    #[test]
    fn claude_usage_text_becomes_two_real_limits() {
        let now: Timestamp = "2026-12-21T22:57:00Z".parse().unwrap();
        let l = claude_usage(USAGE, now);
        assert_eq!(l.iter().map(|x| (x.window.as_str(), x.used_percent, x.estimate)).collect::<Vec<_>>(), [("5-hour", 46.0, false), ("Weekly", 48.0, false)]);
        assert_eq!(l[0].resets_at.as_deref(), Some("2026-12-22T00:00:00Z"));
        assert_eq!(l[1].resets_at.as_deref(), Some("2026-12-25T23:00:00Z"));
        assert_eq!(l[0].as_of.as_deref(), Some("2026-12-21T22:57:00Z"));
    }

    #[test]
    fn claude_usage_text_survives_changes_in_wording() {
        let now: Timestamp = "2026-12-21T22:57:00Z".parse().unwrap();
        assert!(claude_usage("", now).is_empty());
        assert!(claude_usage("Current session: lots used", now).is_empty());
        let odd = claude_usage("Current session: 7.5% used · soon\nCurrent week (all models): 120% used · resets someday", now);
        assert_eq!((odd[0].used_percent, odd[0].resets_at.clone()), (7.5, None));
        assert_eq!((odd[1].used_percent, odd[1].resets_at.clone()), (100.0, None));
        let new_year = claude_usage("Current week (all models): 10% used · resets Jan 2, 3:30pm (Europe/London)", "2026-12-30T10:00:00Z".parse().unwrap());
        assert_eq!(new_year[0].resets_at.as_deref(), Some("2027-01-02T15:30:00Z"));
        let unknown_zone = claude_usage("Current week (all models): 10% used · resets Dec 25, 11pm (Nowhere/Land)", now);
        assert_eq!(unknown_zone[0].resets_at, None);
    }

    #[test]
    fn the_newest_reading_of_a_window_wins() {
        let at = |s: &str, pct: f64| PlanLimit { provider: Provider::Claude, window: "5-hour".into(), used_percent: pct, resets_at: None, detail: None, as_of: Some(s.into()), estimate: false };
        let kept = one_per_window(vec![at("2026-12-21T10:00:00Z", 10.0), at("2026-12-21T09:00:00Z", 99.0)]);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].used_percent, 10.0);
        let kept = one_per_window(vec![at("2026-12-21T09:00:00Z", 99.0), at("2026-12-21T10:00:00Z", 10.0)]);
        assert_eq!(kept[0].used_percent, 10.0);
    }

    #[test]
    fn a_usage_answer_is_used_only_when_it_cost_nothing() {
        assert_eq!(usage_result(r#"{"is_error":false,"num_turns":0,"total_cost_usd":0,"result":"Current session: 1% used"}"#).unwrap(), "Current session: 1% used");
        assert!(usage_result(r#"{"is_error":false,"num_turns":1,"total_cost_usd":0.002,"result":"a model wrote this"}"#).is_err());
        assert!(usage_result(r#"{"is_error":false,"num_turns":0,"result":"no cost field"}"#).is_err());
        assert!(usage_result(r#"{"is_error":true,"num_turns":0,"total_cost_usd":0,"result":"x"}"#).is_err());
        assert!(usage_result("not json").is_err());
    }

    #[test]
    fn the_last_real_reading_survives_a_restart() {
        let at: Timestamp = "2026-12-21T22:57:00Z".parse().unwrap();
        let again = usage_from_snapshot(&usage_snapshot(USAGE, at));
        assert_eq!(again, claude_usage(USAGE, at));
        assert_eq!(again.len(), 2);
        assert!(usage_from_snapshot("").is_empty());
        assert!(usage_from_snapshot(r#"{"at":"nope","text":"x"}"#).is_empty());
        assert!(usage_from_snapshot(r#"{"at":"2026-12-21T22:57:00Z"}"#).is_empty());
    }

    #[test]
    fn two_sources_for_one_window_leave_one_limit() {
        let l = |provider, window: &str, used| PlanLimit { provider, window: window.into(), used_percent: used, ..Default::default() };
        let got = one_per_window(vec![l(Provider::Claude, "5-hour", 10.0), l(Provider::Codex, "5-hour", 5.0), l(Provider::Claude, "5-hour", 44.0), l(Provider::Claude, "Weekly", 3.0)]);
        let seen: Vec<_> = got.iter().map(|g| (g.provider, g.window.as_str(), g.used_percent)).collect();
        assert_eq!(seen, [(Provider::Claude, "5-hour", 44.0), (Provider::Codex, "5-hour", 5.0), (Provider::Claude, "Weekly", 3.0)]);
    }
}
