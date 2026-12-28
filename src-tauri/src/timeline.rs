use crate::AppState;
use crate::events::HookEvent;
use crate::logs::{LogCache, Provider, Request, SessionMeta, project_name};
use crate::snapshot::{FileChange, Record, Store};
use crate::turns::{Check, Turn};
use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

const MATCH_MS: i64 = 60_000;
const MIN_TURNS: usize = 20;
const JUMP_RATIO: f64 = 1.5;
const RECENT_SECONDS: i64 = 14 * 24 * 3600;
const MAX_ROWS: usize = 2_000;

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct Filter {
    pub query: String,
    pub project: String,
    pub provider: Option<Provider>,
    pub changed: bool,
    pub limit: usize,
}

#[derive(Serialize, Debug, Default)]
pub struct Row {
    pub id: String,
    pub session: String,
    pub provider: Provider,
    pub project: String,
    pub title: String,
    pub prompt: String,
    pub at: i64,
    pub model: String,
    pub tokens: u64,
    pub cost: Option<f64>,
    pub credits: Option<f64>,
    pub check: Option<Check>,
    pub snapshot: Option<i64>,
    pub files: Vec<FileChange>,
    pub overlap: bool,
    pub restore: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct JumpChat {
    pub session: String,
    pub title: String,
    pub project: String,
    pub tokens: u64,
}

#[derive(Serialize, Debug)]
pub struct Jump {
    pub provider: Provider,
    pub model: String,
    pub version: String,
    pub previous: String,
    pub ratio: f64,
    pub tokens: u64,
    pub previous_tokens: u64,
    pub turns: usize,
    pub previous_turns: usize,
    pub chats: Vec<JumpChat>,
}

#[derive(Serialize, Debug)]
pub struct Page {
    pub rows: Vec<Row>,
    pub total: usize,
    pub projects: Vec<String>,
    pub jump: Option<Jump>,
}

struct Measured<'a> {
    session: &'a str,
    turn: &'a Turn,
    model: &'a str,
    tokens: u64,
    cost: Option<f64>,
    credits: Option<f64>,
}

fn measure<'a>(turns: impl Iterator<Item = (&'a str, &'a Turn)>, requests: impl Iterator<Item = &'a Request>) -> Vec<Measured<'a>> {
    let mut by_session: HashMap<&str, Vec<&Request>> = HashMap::new();
    let mut seen = HashSet::new();
    for r in requests {
        if r.key.as_deref().is_none_or(|k| seen.insert(k)) {
            by_session.entry(r.session.as_str()).or_default().push(r);
        }
    }
    by_session.values_mut().for_each(|v| v.sort_by_key(|r| r.ts));
    let mut all: Vec<(&str, &Turn)> = turns.collect();
    all.sort_by(|a, b| a.0.cmp(b.0).then(a.1.at.cmp(&b.1.at)).then(b.1.check.is_some().cmp(&a.1.check.is_some())));
    all.dedup_by(|b, a| a.0 == b.0 && a.1.at == b.1.at);
    (0..all.len())
        .map(|i| {
            let (session, turn) = all[i];
            let end = all.get(i + 1).filter(|n| n.0 == session).map(|n| n.1.at);
            let spent = by_session.get(session).map(Vec::as_slice).unwrap_or_default();
            let from = spent.partition_point(|r| r.ts < turn.at);
            let mine = spent[from..].iter().take_while(|r| end.is_none_or(|e| r.ts < e));
            let mut m = Measured { session, turn, model: "", tokens: 0, cost: None, credits: None };
            for r in mine {
                m.model = &r.model;
                m.tokens += r.tokens;
                m.cost = r.cost.map(|c| c + m.cost.unwrap_or(0.0)).or(m.cost);
                m.credits = r.ai_credits.map(|c| c + m.credits.unwrap_or(0.0)).or(m.credits);
            }
            m
        })
        .collect()
}

fn median(mut values: Vec<u64>) -> u64 {
    values.sort_unstable();
    values.get(values.len() / 2).copied().unwrap_or(0)
}

fn jump(measured: &[Measured], meta: &HashMap<&str, &SessionMeta>, titles: &HashMap<&str, &str>, now: Timestamp) -> Option<Jump> {
    let mut groups: HashMap<(Provider, &str), HashMap<&str, Vec<&Measured>>> = HashMap::new();
    for m in measured.iter().filter(|m| m.tokens > 0 && !m.turn.version.is_empty() && !m.model.is_empty()) {
        let provider = meta.get(m.session).map(|x| x.provider).unwrap_or_default();
        groups.entry((provider, m.model)).or_default().entry(m.turn.version.as_str()).or_default().push(m);
    }
    let mut worst: Option<Jump> = None;
    for ((provider, model), versions) in groups {
        let mut ordered: Vec<(Timestamp, &str, Vec<&Measured>)> = versions.into_iter().filter(|(_, t)| t.len() >= MIN_TURNS).filter_map(|(v, t)| Some((t.iter().map(|m| m.turn.at).min()?, v, t))).collect();
        ordered.sort_by_key(|v| v.0);
        let [.., (_, previous, before), (first, version, after)] = ordered.as_slice() else { continue };
        if now.as_second() - first.as_second() > RECENT_SECONDS {
            continue;
        }
        let tokens = median(after.iter().map(|m| m.tokens).collect());
        let previous_tokens = median(before.iter().map(|m| m.tokens).collect());
        let ratio = tokens as f64 / previous_tokens.max(1) as f64;
        if ratio < JUMP_RATIO || worst.as_ref().is_some_and(|w| w.ratio >= ratio) {
            continue;
        }
        let mut per_chat: HashMap<&str, u64> = HashMap::new();
        after.iter().for_each(|m| *per_chat.entry(m.session).or_default() += m.tokens);
        let mut chats: Vec<JumpChat> = per_chat
            .into_iter()
            .map(|(id, tokens)| JumpChat {
                session: id.into(),
                title: titles.get(id).copied().unwrap_or("Untitled").into(),
                project: meta.get(id).map(|m| project_name(&m.cwd)).unwrap_or_default(),
                tokens,
            })
            .collect();
        chats.sort_by(|a, b| b.tokens.cmp(&a.tokens).then(a.session.cmp(&b.session)));
        chats.truncate(3);
        worst = Some(Jump { provider, model: model.into(), version: version.to_string(), previous: previous.to_string(), ratio, tokens, previous_tokens, turns: after.len(), previous_turns: before.len(), chats });
    }
    worst
}

fn overlaps(record: &Record, records: &[Record]) -> bool {
    let end = |r: &Record| if r.done == 0 { r.at } else { r.done };
    records.iter().any(|o| o.at != record.at && !o.restore && o.cwd == record.cwd && o.session != record.session && o.at <= end(record) && record.at <= end(o))
}

fn from_record(record: &Record, records: &[Record]) -> Row {
    Row {
        id: format!("r{}", record.at),
        session: record.session.clone(),
        project: project_name(&record.cwd),
        at: record.at,
        snapshot: Some(record.at),
        files: record.files.clone(),
        overlap: overlaps(record, records),
        restore: record.restore,
        ..Row::default()
    }
}

pub fn build(cache: &LogCache, records: &[Record], filter: &Filter, now: Timestamp) -> Page {
    page(&cache.meta(), &cache.titles(), cache.turns(), cache.requests(), records, filter, now)
}

fn page<'a>(
    meta: &HashMap<&str, &SessionMeta>,
    titles: &HashMap<&str, &str>,
    turns: impl Iterator<Item = (&'a str, &'a Turn)>,
    requests: impl Iterator<Item = &'a Request>,
    records: &[Record],
    filter: &Filter,
    now: Timestamp,
) -> Page {
    let measured = measure(turns, requests);
    let mut rows: Vec<Row> = measured
        .iter()
        .map(|m| {
            let info = meta.get(m.session);
            Row {
                id: format!("{}@{}", m.session, m.turn.at.as_millisecond()),
                session: m.session.into(),
                provider: info.map(|i| i.provider).unwrap_or_default(),
                project: info.filter(|i| !i.cwd.is_empty()).map(|i| project_name(&i.cwd)).unwrap_or_else(|| "unknown".into()),
                title: titles.get(m.session).copied().unwrap_or_default().into(),
                prompt: m.turn.text.clone(),
                at: m.turn.at.as_millisecond(),
                model: m.model.into(),
                tokens: m.tokens,
                cost: m.cost,
                credits: m.credits,
                check: m.turn.check.clone(),
                ..Row::default()
            }
        })
        .collect();
    let mut by_session: HashMap<&str, Vec<usize>> = HashMap::new();
    measured.iter().enumerate().for_each(|(i, m)| by_session.entry(m.session).or_default().push(i));
    for record in records {
        let found = by_session
            .get(record.session.as_str())
            .filter(|_| !record.restore)
            .and_then(|list| list.iter().copied().filter(|&i| rows[i].snapshot.is_none() && (rows[i].at - record.at).abs() <= MATCH_MS).min_by_key(|&i| (rows[i].at - record.at).abs()));
        match found {
            Some(i) => {
                rows[i].snapshot = Some(record.at);
                rows[i].files = record.files.clone();
                rows[i].overlap = overlaps(record, records);
            }
            None if !record.files.is_empty() => {
                let mut row = from_record(record, records);
                if let Some(info) = meta.get(record.session.as_str()) {
                    row.provider = info.provider;
                }
                rows.push(row);
            }
            None => {}
        }
    }
    let projects: BTreeSet<String> = rows.iter().map(|r| r.project.clone()).filter(|p| p != "unknown").collect();
    let query = filter.query.trim().to_lowercase();
    rows.retain(|r| {
        (filter.project.is_empty() || r.project == filter.project)
            && filter.provider.is_none_or(|p| r.provider == p)
            && (!filter.changed || !r.files.is_empty())
            && (query.is_empty() || [&r.prompt, &r.title, &r.project].iter().any(|t| t.to_lowercase().contains(&query)))
    });
    rows.sort_by(|a, b| b.at.cmp(&a.at).then(a.id.cmp(&b.id)));
    let total = rows.len();
    rows.truncate(filter.limit.clamp(1, MAX_ROWS));
    Page { rows, total, projects: projects.into_iter().collect(), jump: jump(&measured, meta, titles, now) }
}

const FRESH_EVENT_SECONDS: i64 = 30;

fn enabled(app: &AppHandle) -> bool {
    app.try_state::<AppState>().and_then(|s| crate::get_settings(s).ok()).is_some_and(|s| s.undo_snapshots)
}

pub fn note_turn(app: &AppHandle, store: &Store, cwd: &str, session: &str, begin: bool) {
    let now = Timestamp::now().as_millisecond();
    if !begin {
        store.finish(cwd, session, now);
    } else if enabled(app) {
        store.begin(cwd, session, now);
    }
}

pub fn hook_listener(app: AppHandle, store: Arc<Store>) -> impl Fn(&HookEvent) + Send + 'static {
    let (sender, receiver) = std::sync::mpsc::channel::<(String, String, bool)>();
    std::thread::spawn(move || {
        for (cwd, session, begin) in receiver {
            note_turn(&app, &store, &cwd, &session, begin);
        }
    });
    move |e: &HookEvent| {
        let begin = match e.event.as_str() {
            "UserPromptSubmit" => true,
            "Stop" | "Interrupt" | "SessionEnd" => false,
            _ => return,
        };
        let fresh = e.ts.parse::<Timestamp>().is_ok_and(|t| Timestamp::now().as_second() - t.as_second() < FRESH_EVENT_SECONDS);
        if fresh && std::path::Path::new(&e.cwd).is_absolute() && std::path::Path::new(&e.cwd).is_dir() {
            let _ = sender.send((e.cwd.clone(), e.session_id.clone(), begin));
        }
    }
}

#[tauri::command]
pub async fn timeline(app: AppHandle, filter: Filter) -> Result<Page, String> {
    crate::blocking(app, move |state| {
        let records = state.turns.list();
        let mut cache = state.cache.lock().map_err(|e| e.to_string())?;
        crate::refresh(state, &mut cache);
        Ok(build(&cache, &records, &filter, Timestamp::now()))
    })
    .await
}

#[tauri::command]
pub async fn timeline_patch(app: AppHandle, at: i64, path: String) -> Result<String, String> {
    crate::blocking(app, move |state| state.turns.patch(at, &path)).await
}

#[tauri::command]
pub async fn timeline_since(app: AppHandle, at: i64) -> Result<Vec<String>, String> {
    crate::blocking(app, move |state| state.turns.changed_since(at)).await
}

#[tauri::command]
pub async fn timeline_restore(app: AppHandle, at: i64, paths: Vec<String>) -> Result<usize, String> {
    crate::blocking(app, move |state| state.turns.restore(at, &paths, Timestamp::now().as_millisecond())).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(at: i64, version: &str) -> Turn {
        Turn { at: Timestamp::from_second(at).unwrap(), text: format!("ask {at}"), version: version.into(), check: None }
    }

    fn request(session: &str, at: i64, tokens: u64) -> Request {
        Request { provider: Provider::Claude, key: Some(format!("{session}{at}")), ts: Timestamp::from_second(at).unwrap(), session: session.into(), project: "p".into(), model: "m".into(), tokens, output: 1, cost: Some(0.5), cache_saved: 0.0, ai_credits: None }
    }

    #[test]
    fn counts_each_turn_and_reports_a_jump_after_an_update() {
        let now = Timestamp::from_second(100_000).unwrap();
        let turns: Vec<(String, Turn)> = (0..40).map(|i| ("s".to_string(), turn(1_000 + i * 100, if i < 20 { "1.0" } else { "1.1" }))).collect();
        let requests: Vec<Request> = (0..40).flat_map(|i| [request("s", 1_001 + i * 100, if i < 20 { 50 } else { 120 }), request("s", 1_002 + i * 100, 10)]).collect();
        let meta_owned = SessionMeta { cwd: "/code/web-shop".into(), ..SessionMeta::default() };
        let meta = HashMap::from([("s", &meta_owned)]);
        let record = Record { at: 1_000_000 - 1_000, done: 1_000_000, session: "s".into(), cwd: "/code/web-shop".into(), files: vec![FileChange { path: "a".into(), status: 'M', add: 1, del: 0 }], ..Record::default() };
        let all = Filter { limit: 100, ..Filter::default() };
        let got = page(&meta, &HashMap::new(), turns.iter().map(|(s, t)| (s.as_str(), t)), requests.iter(), &[record], &all, now);
        assert_eq!(got.total, 40);
        assert_eq!((got.rows[0].tokens, got.rows[0].cost, got.rows[0].project.as_str()), (130, Some(1.0), "web-shop"));
        let first = got.rows.iter().find(|r| r.at == 1_000_000).unwrap();
        assert_eq!((first.snapshot, first.files.len()), (Some(999_000), 1));
        let jump = got.jump.unwrap();
        assert_eq!((jump.previous.as_str(), jump.version.as_str(), jump.previous_tokens, jump.tokens), ("1.0", "1.1", 60, 130));
        let changed = Filter { changed: true, limit: 100, ..Filter::default() };
        assert_eq!(page(&meta, &HashMap::new(), turns.iter().map(|(s, t)| (s.as_str(), t)), requests.iter(), &[], &changed, now).total, 0);
    }
}
