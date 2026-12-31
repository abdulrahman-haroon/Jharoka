mod acp;
mod actions;
mod alerts;
mod assistant;
mod audio;
mod bakeoff;
mod code;
mod blueprint;
mod browse;
mod codex;
mod codex_task;
mod context;
mod copilot;
mod download;
mod events;
mod explore;
mod folders;
mod github;
mod hooks;
mod images;
mod intent;
mod isolation;
mod library;
mod links;
mod refs;
mod local;
mod limits;
mod logs;
mod groups;
mod hidden;
mod mutes;
mod names;
mod packs;
mod picker;
mod plugins;
mod piper;
mod policy;
mod pricing;
mod projectfiles;
mod preview;
mod push;
mod recap;
mod remote;
mod scan;
mod settings;
mod smart;
mod snapshot;
mod sound;
mod speech;
mod starter;
mod stats;
mod system;
mod timeline;
mod transcript;
mod turns;
mod tts;
mod voice;
mod workspace;

use events::{AlertKind, LiveStore, State};
use jiff::{SignedDuration, Timestamp, ZonedDateTime};
use logs::Provider;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State as TauriState, WindowEvent};

struct AppState {
    previews: preview::Previews,
    claude_dir: PathBuf,
    codex_dir: PathBuf,
    pack_offer: Mutex<Option<PathBuf>>,
    /// Log folders of every supported agent.
    roots: Vec<(PathBuf, Provider)>,
    cache: Mutex<logs::LogCache>,
    live: LiveStore,
    replies: actions::Replies,
    tasks: workspace::Tasks,
    memory: Mutex<context::Memory>,
    speech: speech::Speech,
    tts: tts::Tts,
    piper: piper::Piper,
    voice: voice::Voice,
    voice_keys: std::sync::mpsc::Sender<bool>,
    voice_key: Mutex<Option<String>>,
    folders: Mutex<Vec<folders::Folder>>,
    folders_path: PathBuf,
    follow: Mutex<Option<String>>,
    project_roots: Mutex<Vec<String>>,
    project_roots_path: PathBuf,
    nav: Mutex<Option<assistant::Nav>>,
    /// Session states from the latest dashboard, so actions can refuse to touch running sessions.
    states: Mutex<HashMap<String, &'static str>>,
    /// Installed copy of the hook script that settings.json points at.
    script_path: PathBuf,
    /// Claude Code's plan-limit numbers, saved by the status-line wrapper.
    claude_limits_path: PathBuf,
    claude_probe: Mutex<Vec<logs::PlanLimit>>,
    codex_probe: Mutex<Vec<logs::PlanLimit>>,
    claude_models: Mutex<Vec<String>>,
    claude_catalog: Mutex<Vec<actions::ClaudeModel>>,
    copilot_probe_dir: PathBuf,
    copilot_models: Mutex<Vec<copilot::CopilotModel>>,
    codex_models: Mutex<Vec<copilot::CopilotModel>>,
    claude_usage_path: PathBuf,
    claude_probe_tried: std::sync::atomic::AtomicBool,
    machine: Mutex<system::Sampler>,
    settings: Mutex<settings::Settings>,
    github: Mutex<Option<(std::time::Instant, github::GithubStats)>>,
    github_progress: github::Progress,
    /// One GitHub fetch at a time: a second caller waits for the first and reuses its answer.
    github_gate: Mutex<()>,
    /// Sessions the user stopped from here, and when: shown as idle until they do something new.
    stopped: Mutex<HashMap<String, Timestamp>>,
    settings_path: PathBuf,
    approvals: events::Approvals,
    /// Where answers to permission prompts are dropped for the waiting hook script.
    decisions_dir: PathBuf,
    /// Exists while the floating widget is on, so it comes back after a restart.
    widget_flag: PathBuf,
    /// Sessions that finished and the user hasn't checked yet: the tray's badge dot.
    unchecked: Mutex<HashSet<String>>,
    /// The user's names, notes, tags and pins, mirrored in `organize_path`.
    organize: Mutex<library::Organize>,
    organize_path: PathBuf,
    /// Muted / snoozed sessions and projects.
    mutes: Mutex<mutes::Mutes>,
    mutes_path: PathBuf,
    groups_path: PathBuf,
    hidden: Mutex<Vec<String>>,
    hidden_path: PathBuf,
    links: Mutex<Vec<links::Link>>,
    links_path: PathBuf,
    pics: Mutex<Vec<images::Pic>>,
    /// The message being written for a spoken task, shared by the voice card and the Home box.
    draft: Mutex<String>,
    chat_extra: Mutex<Vec<String>>,
    /// Whether the Home page, which has its own message box, is on screen.
    home_box: std::sync::atomic::AtomicBool,
    /// Saved conversation copies ("Keep history").
    saved_dir: PathBuf,
    attachments_dir: PathBuf,
    /// Bake-offs the user started (one task, several agents, one git worktree each).
    bakeoff_path: PathBuf,
    turns: Arc<snapshot::Store>,
}

/// The user's own session names win over the agent's titles, everywhere titles are shown.
fn titles_with_names<'a>(cache: &'a logs::LogCache, marks: &'a library::Organize) -> HashMap<&'a str, &'a str> {
    let mut titles = cache.titles();
    titles.extend(marks.iter().filter(|(_, m)| !m.name.is_empty()).map(|(id, m)| (id.as_str(), m.name.as_str())));
    titles
}

/// The user looked at this session (opened it from AgentPulse).
fn mark_checked(state: &AppState, id: &str) {
    if let Ok(mut u) = state.unchecked.lock() {
        u.remove(id);
    }
}

/// Widget's "N new" pill: everything counts as checked.
#[tauri::command]
fn mark_all_checked(state: TauriState<'_, AppState>) {
    if let Ok(mut u) = state.unchecked.lock() {
        u.clear();
    }
}

/// Answers a permission prompt that the hook is holding open. Only requests the hook actually
/// sent (and that haven't expired) can be answered; the id is a UUID, so it's safe as a filename.
#[tauri::command]
fn decide_permission(state: TauriState<'_, AppState>, request_id: String, allow: bool, reason: String, answers: Option<HashMap<String, String>>) -> Result<(), String> {
    let mut approvals = state.approvals.lock().map_err(|e| e.to_string())?;
    events::decide(&mut approvals, &state.decisions_dir, &request_id, allow, &reason, &answers.unwrap_or_default(), Timestamp::now())
}

#[tauri::command]
fn get_settings(state: TauriState<'_, AppState>) -> Result<settings::Settings, String> {
    state.settings.lock().map(|s| s.clone()).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(app: AppHandle, state: TauriState<'_, AppState>, settings: settings::Settings) -> Result<settings::Settings, String> {
    let settings = settings::Settings { local_models: state.settings.lock().map_err(|e| e.to_string())?.local_models.clone(), ..settings };
    settings::save(&state.settings_path, &settings)?;
    *state.settings.lock().map_err(|e| e.to_string())? = settings.clone();
    apply_voice_hotkey(&app)?;
    Ok(settings)
}

const GITHUB_FRESH: Duration = Duration::from_secs(600);

/// Pull requests and issues of the repos behind the user's projects, via their own `gh` login.
/// Off until the user turns it on; cached for ten minutes so a refresh storm can't hammer GitHub.
#[tauri::command]
async fn github_stats(app: AppHandle, refresh: bool) -> Result<github::GithubStats, String> {
    blocking(app, move |state| fetch_github(state, refresh)).await
}

#[tauri::command]
async fn github_pull_preview(app: AppHandle, repo: String, number: u64) -> Result<Vec<github::PreviewFile>, String> {
    blocking(app, move |state| {
        let all_accounts = {
            let settings = state.settings.lock().map_err(|e| e.to_string())?;
            if !settings.github.enabled {
                return Err("GitHub stats are turned off.".into());
            }
            settings.github.all_accounts
        };
        let account = {
            let cached = state.github.lock().map_err(|e| e.to_string())?;
            let stats = cached.as_ref().map(|(_, stats)| stats).ok_or("Refresh GitHub before previewing changes.")?;
            github::preview_account(stats, &repo, number)?
        };
        let accounts = actions::gh_accounts();
        let selected = accounts.iter().find(|(name, _)| name.eq_ignore_ascii_case(&account)).ok_or("The account used for this repository is no longer signed in. Refresh GitHub.")?;
        let token = if selected.1 {
            None
        } else if all_accounts {
            Some(actions::gh_token(&selected.0)?)
        } else {
            return Err("Enable all accounts or refresh GitHub to preview this repository.".into());
        };
        github::pull_preview(&repo, number, token.as_deref())
    }).await
}

/// The GitHub fetch behind the page and the background refresher. While one is running, a page that
/// asks without insisting gets the last answer at once; otherwise it waits for the running one.
fn fetch_github(state: &AppState, refresh: bool) -> Result<github::GithubStats, String> {
    use std::sync::atomic::Ordering::Relaxed;
    let all_accounts = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        if !s.github.enabled {
            return Err("GitHub stats are turned off.".into());
        }
        s.github.all_accounts
    };
    let cached = |max_age: Duration| state.github.lock().ok().and_then(|g| g.as_ref().filter(|(at, _)| at.elapsed() < max_age).map(|(_, s)| s.clone()));
    if !refresh {
        let any = state.github.lock().ok().and_then(|g| g.as_ref().map(|(_, s)| s.clone()));
        if let Some(stats) = cached(GITHUB_FRESH).or_else(|| any.filter(|_| state.github_progress.running.load(Relaxed))) {
            return Ok(stats);
        }
    }
    let _gate = state.github_gate.lock().map_err(|e| e.to_string())?;
    if let Some(stats) = cached(if refresh { Duration::from_secs(5) } else { GITHUB_FRESH }) {
        return Ok(stats);
    }
    let _running = github::Running::start(&state.github_progress);
    let (repos, checked, unmatched) = {
        let cache = state.cache.lock().map_err(|e| e.to_string())?;
        let mut metas: Vec<_> = cache.meta().into_values().filter(|m| !m.cwd.is_empty()).collect();
        metas.sort_by_key(|m| std::cmp::Reverse(m.last_ts));
        let mut seen = std::collections::HashSet::new();
        let mut repos: Vec<github::Target> = Vec::new();
        let mut unmatched: Vec<String> = Vec::new();
        let mut checked = 0;
        for m in metas.iter().filter(|m| seen.insert(m.cwd.clone())) {
            checked += 1;
            let project = logs::project_name(&m.cwd);
            match github::find_repo(std::path::Path::new(&m.cwd)) {
                Some(r) if !repos.iter().any(|t| t.repo == r.repo) => repos.push(github::Target { repo: r.repo, project, alias: r.alias }),
                Some(_) => {}
                None if !unmatched.contains(&project) && unmatched.len() < 12 => unmatched.push(project),
                None => {}
            }
        }
        (repos, checked, unmatched)
    };
    let stats = github::fetch(&repos, all_accounts, checked, unmatched, &state.github_progress)?;
    *state.github.lock().map_err(|e| e.to_string())? = Some((std::time::Instant::now(), stats.clone()));
    Ok(stats)
}

/// Keeps the GitHub numbers fresh without anyone watching: first a few seconds after start, then every
/// ten minutes, only while the feature is on.
fn spawn_github_refresher(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        loop {
            let state = app.state::<AppState>();
            let _ = fetch_github(&state, true);
            std::thread::sleep(GITHUB_FRESH);
        }
    });
}

#[derive(serde::Serialize)]
struct BackgroundTask {
    id: &'static str,
    label: String,
    done: usize,
    total: usize,
}

/// What the app is doing out of sight, for the status line.
#[tauri::command]
fn background_tasks(state: TauriState<'_, AppState>) -> Vec<BackgroundTask> {
    let p = state.github_progress.view();
    if !p.running {
        return vec![];
    }
    vec![BackgroundTask { id: "github", label: "Reading GitHub".into(), done: p.done, total: p.total }]
}

/// "It is not running": shows a session as idle without ending anything, for the ones Jharoka has no
/// process for (started before its hooks recorded one, or its terminal vanished).
#[tauri::command]
fn mark_session_idle(state: TauriState<'_, AppState>, id: String) -> Result<(), String> {
    if !actions::is_uuid(&id) {
        return Err("Invalid session id.".into());
    }
    let terminal_claude = state.cache.lock().map_err(|e| e.to_string())?.meta().get(id.as_str()).is_some_and(|m| m.entrypoint == "cli" && m.provider == logs::Provider::Claude);
    if !terminal_claude {
        return Err("Only Claude Code sessions in a terminal can be marked as not running.".into());
    }
    state.stopped.lock().map_err(|e| e.to_string())?.insert(id, Timestamp::now());
    Ok(())
}

/// Ends the Claude Code process of a terminal session that is working or waiting. The process id comes
/// from our own hook record of that session, never from the window, and must still be Claude Code.
#[tauri::command]
async fn stop_session(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |state| {
        if !actions::is_uuid(&id) {
            return Err("Invalid session id.".into());
        }
        let (recorded, cli, launched) = {
            let live = state.live.lock().map_err(|e| e.to_string())?;
            let cache = state.cache.lock().map_err(|e| e.to_string())?;
            let meta = cache.meta();
            let m = meta.get(id.as_str());
            (live.get(&id).and_then(|l| l.agent_pid), m.is_some_and(|m| m.entrypoint == "cli"), m.is_some_and(|m| m.last_prompt.contains(starter::BRIEF_FILE)))
        };
        if !cli {
            return Err("Only terminal sessions can be stopped from here.".into());
        }
        let pid = match recorded {
            Some(pid) => pid,
            None if launched => match actions::launched_agents().as_slice() {
                [only] => *only,
                [] => {
                    state.stopped.lock().map_err(|e| e.to_string())?.insert(id, Timestamp::now());
                    return Err("No Claude Code program is running for it any more, so it is now shown as idle.".into());
                }
                _ => return Err("More than one Jharoka setup session is running, so Jharoka can't tell which is this one. Close its terminal window yourself.".into()),
            },
            None => return Err("Jharoka only knows how to stop sessions it started, or terminal sessions that began after its hooks were connected.".into()),
        };
        actions::stop_agent(pid)?;
        state.stopped.lock().map_err(|e| e.to_string())?.insert(id, Timestamp::now());
        Ok(())
    })
    .await
}

/// Opens a github.com page in the browser.
#[tauri::command]
async fn open_github(app: AppHandle, url: String) -> Result<(), String> {
    blocking(app, move |_| actions::open_github(&url)).await
}

/// How far the running GitHub fetch has got.
#[tauri::command]
fn github_progress(state: TauriState<'_, AppState>) -> github::ProgressView {
    state.github_progress.view()
}

/// The accounts the GitHub CLI is signed in with (cheap: no repository is read).
#[tauri::command]
async fn github_accounts(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(app, move |_| Ok(actions::gh_accounts().into_iter().map(|a| a.0).collect())).await
}

/// Opens a terminal where the user adds another GitHub account to the GitHub CLI.
#[tauri::command]
async fn github_connect(app: AppHandle) -> Result<(), String> {
    blocking(app, move |_| actions::gh_login()).await
}

/// Turns what Claude's own usage screen shows right now into dollar budgets, so the estimate for
/// sessions that never reach the status line (the VS Code extension) matches it.
#[tauri::command]
fn calibrate_claude(state: TauriState<'_, AppState>, five_hour_percent: Option<f64>, weekly_percent: Option<f64>, weekly_resets: Option<String>) -> Result<settings::Settings, String> {
    let valid = |p: &f64| p.is_finite() && (1.0..=100.0).contains(p);
    if !five_hour_percent.iter().chain(weekly_percent.iter()).all(valid) {
        return Err("Enter a percentage between 1 and 100.".into());
    }
    let reset = weekly_resets.as_deref().map(|t| t.parse::<jiff::Timestamp>().map_err(|_| "That reset time is not a valid date.".to_string())).transpose()?;
    let now = jiff::Timestamp::now();
    let (five, week) = {
        let cache = state.cache.lock().map_err(|e| e.to_string())?;
        limits::claude_used(cache.requests(), reset, now)
    };
    let mut s = state.settings.lock().map_err(|e| e.to_string())?;
    if let Some(p) = five_hour_percent {
        if five <= 0.0 {
            return Err("No Claude spend in the current 5-hour window, so there is nothing to calibrate against yet. Send a message first.".into());
        }
        s.limits.claude_five_hour_usd = (five / (p / 100.0)).round();
    }
    if let Some(p) = weekly_percent {
        if week <= 0.0 || reset.is_none() {
            return Err("Enter when your weekly limit resets, and make sure Claude was used this week.".into());
        }
        s.limits.claude_weekly_usd = (week / (p / 100.0)).round();
        s.limits.claude_week_reset = reset.map(|t| t.to_string());
    }
    settings::validate(&s)?;
    settings::save(&state.settings_path, &s)?;
    Ok(s.clone())
}

/// Sends an example "finished" push with the given (unsaved) settings, so the user sees on their
/// phone exactly what real alerts will look like (generic or detailed). Example data, not theirs.
#[tauri::command]
async fn test_push(push: settings::PushSettings) -> Result<(), String> {
    settings::validate_push(&push)?;
    let sample = events::Alert {
        kind: AlertKind::Done,
        project: "example-project".into(),
        title: String::new(),
        body: String::new(),
        session: String::new(),
        took_secs: Some(754),
    };
    let details = push::Details {
        agent: "Claude Code".into(),
        session_title: "Add dark mode toggle".into(),
        last_prompt: "add a dark mode toggle to the settings page and remember the choice".into(),
        model: "claude-opus-5-5".into(),
        cost: Some(2.78),
        last_reply: "Done. The toggle is in Settings and your choice is remembered. All tests pass.".into(),
    };
    let mut body = push::payload(&push, &sample, &details);
    body["title"] = format!("Test: {}", body["title"].as_str().unwrap_or_default()).into();
    body["message"] = format!("{}\n(example from Jharoka, it's working)", body["message"].as_str().unwrap_or_default()).into();
    push::send(&push, &body).await
}

/// The widget's bell: alert sounds on/off, every other setting kept. Narrower than save_settings,
/// so the widget never gets to change push or approval settings.
#[tauri::command]
fn set_sound(state: TauriState<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let mut current = state.settings.lock().map_err(|e| e.to_string())?;
    let mut next = current.clone();
    next.sound.enabled = enabled;
    settings::save(&state.settings_path, &next)?;
    *current = next;
    Ok(enabled)
}

/// Plays an alert chime so the user can hear it (Settings → "Play").
#[tauri::command]
fn test_sound(kind: String) {
    sound::play(if kind == "needs_you" { AlertKind::NeedsYou } else { AlertKind::Done });
}

/// What our own log index knows about a session, for the phone message. Hook-only sessions
/// (no log yet) are Claude Code with nothing else known.
fn push_details(app: &AppHandle, session: &str, with_reply: bool) -> push::Details {
    let state = app.state::<AppState>();
    // Only the final message of the latest turn: nothing if the user spoke last.
    let last_reply = with_reply
        .then(|| session_files(&state).ok()?.get(session).map(|f| transcript::read(f))?.pop())
        .flatten()
        .filter(|m| m.role == "agent")
        .map(|m| m.text)
        .unwrap_or_default();
    let Ok(cache) = state.cache.lock() else { return push::Details::default() };
    let meta = cache.meta();
    let m = meta.get(session);
    let costs: Vec<f64> = cache.requests().filter(|r| r.session == session).filter_map(|r| r.cost).collect();
    if local::chat_model(None, m.and_then(|m| m.model.as_deref())).is_some() {
        return push::Details { agent: "Local model".into(), ..push::Details::default() };
    }
    push::Details {
        agent: m.map_or(Provider::Claude, |m| m.provider).label().to_string(),
        session_title: cache.titles().get(session).map(|t| t.to_string()).unwrap_or_default(),
        last_prompt: m.map(|m| m.last_prompt.clone()).unwrap_or_default(),
        model: m.and_then(|m| m.model.clone()).filter(|x| !x.starts_with('<')).unwrap_or_default(),
        cost: (!costs.is_empty()).then(|| costs.iter().sum()),
        last_reply,
    }
}

/// Desktop notification and chime for every alert; phone push if the user turned it on.
fn on_alert(app: &AppHandle, alert: &events::Alert) {
    let muted = is_muted(&app.state::<AppState>(), alert);
    if !muted {
        toast(app, alert);
    }
    if alert.kind == AlertKind::Done && !alert.session.is_empty() {
        if let Ok(mut memory) = app.state::<AppState>().memory.lock() {
            memory.record(&alert.project, &alert.session, Timestamp::now());
        }
    }
    if alert.kind == AlertKind::Done && !alert.session.is_empty() {
        if let Ok(mut u) = app.state::<AppState>().unchecked.lock() {
            u.insert(alert.session.clone());
        }
    }
    if muted {
        return;
    }
    let s = app.state::<AppState>().settings.lock().map(|s| s.clone()).unwrap_or_default();
    if s.alerts.silences(alert.kind, ZonedDateTime::now().time()) {
        return;
    }
    if s.sound.wanted(alert.kind) {
        sound::play(alert.kind);
    }
    if s.speak.wanted(alert.kind) {
        let state = app.state::<AppState>();
        let result = (alert.kind == AlertKind::Done && !alert.session.is_empty())
            .then(|| state.tasks.list().into_iter().find(|t| t.status == workspace::Status::Idle && t.session_id.as_deref() == Some(alert.session.as_str())))
            .flatten()
            .and_then(|t| state.tasks.reply_text(&t.id).ok().flatten().map(|text| tts::result_line(&t.project, &text, t.files.len())));
        let repeat_ask = alert.kind == AlertKind::NeedsYou && !state.tts.may_ask_aloud();
        if let Some(line) = result.or_else(|| tts::alert_line(alert)).filter(|_| !repeat_ask) {
            state.tts.speak(&line, &s.speak, &state.piper);
        }
    }
    if push::wanted(&s.push, alert) {
        let body = push::payload(&s.push, alert, &push_details(app, &alert.session, s.push.include_reply && alert.kind == AlertKind::Done));
        tauri::async_runtime::spawn(async move {
            if let Err(e) = push::send(&s.push, &body).await {
                eprintln!("[agentpulse] phone push failed: {e}");
            }
        });
    }
}

const USAGE_EVERY: Duration = Duration::from_secs(15 * 60);
const USAGE_EVERY_BUSY: Duration = Duration::from_secs(3 * 60);
const USAGE_AFTER_WORK: Duration = Duration::from_secs(60);
const USAGE_TICK: Duration = Duration::from_secs(10);

fn usage_due(since: Duration, busy: bool, finished: bool) -> bool {
    since >= USAGE_EVERY || (busy && since >= USAGE_EVERY_BUSY) || (finished && since >= USAGE_AFTER_WORK)
}

fn chat_working(state: &AppState) -> bool {
    state.tasks.list().iter().any(|t| t.status == workspace::Status::Working) || state.states.lock().is_ok_and(|s| s.values().any(|v| *v == "working"))
}

fn probe_usage(state: &AppState) -> Result<(), String> {
    let text = actions::claude_usage(Duration::from_secs(40))?;
    let at = Timestamp::now();
    let found = limits::claude_usage(&text, at);
    if found.is_empty() {
        return Err("Claude Code's usage answer wasn't in a form Jharoka understands.".into());
    }
    if let Err(e) = write_atomic(&state.claude_usage_path, &limits::usage_snapshot(&text, at)) {
        eprintln!("[agentpulse] couldn't remember the Claude usage reading: {e}");
    }
    *state.claude_probe.lock().map_err(|e| e.to_string())? = found;
    Ok(())
}

fn probe_codex_usage(state: &AppState) {
    if !state.codex_dir.join("auth.json").exists() {
        return;
    }
    match actions::codex_usage(Duration::from_secs(30)) {
        Ok(reply) => {
            let found = codex::live_limits(&reply, Timestamp::now());
            if let (Ok(mut kept), false) = (state.codex_probe.lock(), found.is_empty()) {
                *kept = found;
            }
        }
        Err(e) => eprintln!("[agentpulse] Codex usage check skipped: {e}"),
    }
}

fn spawn_usage_probe(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        loop {
            let state = app.state::<AppState>();
            let wanted = state.settings.lock().map(|s| !s.limits.claude_probe_off).unwrap_or(false);
            if wanted && actions::claude_available() {
                if let Err(e) = probe_usage(&state) {
                    eprintln!("[agentpulse] Claude usage check skipped: {e}");
                }
            }
            state.claude_probe_tried.store(true, std::sync::atomic::Ordering::Relaxed);
            if wanted {
                probe_codex_usage(&state);
            }
            let probed = std::time::Instant::now();
            let (mut was_busy, mut finished) = (false, false);
            loop {
                std::thread::sleep(USAGE_TICK);
                let busy = chat_working(&state);
                finished |= was_busy && !busy;
                was_busy = busy;
                if usage_due(probed.elapsed(), busy, finished) {
                    break;
                }
            }
        }
    });
}

/// What Claude Code itself resolves its aliases to (`opus`, `sonnet`...), so a new release shows up
/// without an update of Jharoka. Checked at start and every 6 hours; costs no tokens.
fn spawn_model_probe(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();
        if let Some(home) = copilot_home(&app) {
            let fill = |s: &AppState| { let m = read_copilot_models(&home, &s.copilot_probe_dir); if !m.is_empty() { if let Ok(mut g) = s.copilot_models.lock() { *g = m } } };
            fill(&state);
            if actions::agent_exe("copilot").is_some() {
                actions::copilot_models_probe(&state.copilot_probe_dir, Duration::from_secs(60));
                fill(&state);
            }
        }
        if let Some(result) = actions::codex_model_list(Duration::from_secs(40)) {
            let found = codex_task::models_of(&result);
            if !found.is_empty() {
                if let Ok(mut m) = state.codex_models.lock() {
                    *m = found;
                }
            }
        }
        if actions::claude_available() {
            let found = actions::claude_model_ids(Duration::from_secs(40));
            if !found.is_empty() {
                if let Ok(mut m) = state.claude_models.lock() {
                    *m = found;
                }
            }
            let catalog = claude_catalog_read(&app);
            if !catalog.is_empty() {
                if let Ok(mut c) = state.claude_catalog.lock() { *c = catalog }
            }
        }
        std::thread::sleep(Duration::from_secs(6 * 3600));
    });
}

/// Copilot's own model list: the newest debug logs of the CLI (and Visual Studio's), else the
/// database it caches the list in. Read-only; each file is capped at 8 MB.
fn read_copilot_models(home: &std::path::Path, probe: &std::path::Path) -> Vec<copilot::CopilotModel> {
    use std::io::Read;
    let read = |p: &std::path::Path, cap: u64| { let mut b = Vec::new(); let _ = std::fs::File::open(p).map(|f| f.take(cap).read_to_end(&mut b)); b };
    let mut dirs = vec![probe.to_path_buf(), home.join("logs")];
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local).join("Microsoft/VisualStudio/CopilotCli/logs"));
    }
    let mut all: Vec<copilot::CopilotModel> = Vec::new();
    for dir in dirs {
        let mut files: Vec<_> = std::fs::read_dir(&dir).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "log")).filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
        files.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, path) in files.into_iter().take(4) {
            for m in copilot::models_from_log(&String::from_utf8_lossy(&read(&path, 8 << 20))) {
                if !all.iter().any(|x| x.id == m.id) { all.push(m) }
            }
        }
    }
    if all.is_empty() {
        for f in ["data.db", "data.db-wal"] {
            for m in copilot::model_catalog(&read(&home.join(f), 16 << 20)) {
                if !all.iter().any(|x| x.id == m.id) { all.push(m) }
            }
        }
    }
    all
}

fn claude_catalog_read(app: &AppHandle) -> Vec<actions::ClaudeModel> {
    let Ok(home) = app.path().home_dir() else { return Vec::new() };
    let dir = logs::claude_dir(&home).join("cache").join("model-catalog");
    let newest = std::fs::read_dir(dir).into_iter().flatten().flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with("-cc.json"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).max();
    newest.and_then(|(_, p)| std::fs::read_to_string(p).ok()).map(|t| actions::claude_catalog_from(&t)).unwrap_or_default()
}

#[tauri::command]
fn claude_catalog(app: AppHandle) -> Vec<actions::ClaudeModel> {
    app.state::<AppState>().claude_catalog.lock().map(|m| m.clone()).unwrap_or_default()
}

fn copilot_home(app: &AppHandle) -> Option<PathBuf> {
    std::env::var_os("COPILOT_HOME").map(PathBuf::from).or_else(|| app.path().home_dir().ok().map(|h| h.join(".copilot")))
}

#[tauri::command]
fn copilot_models(app: AppHandle) -> Vec<copilot::CopilotModel> {
    app.state::<AppState>().copilot_models.lock().map(|m| m.clone()).unwrap_or_default()
}

#[tauri::command]
fn codex_models(state: tauri::State<'_, AppState>) -> Vec<copilot::CopilotModel> {
    state.codex_models.lock().map(|m| m.clone()).unwrap_or_default()
}

#[tauri::command]
fn claude_models(state: tauri::State<'_, AppState>) -> Vec<String> {
    state.claude_models.lock().map(|m| m.clone()).unwrap_or_default()
}

#[tauri::command]
async fn refresh_usage(app: AppHandle) -> Result<(), String> {
    blocking(app, |state| {
        probe_codex_usage(state);
        if !actions::claude_available() {
            return Err("Couldn't find the `claude` command.".into());
        }
        let result = probe_usage(state);
        state.claude_probe_tried.store(true, std::sync::atomic::Ordering::Relaxed);
        result
    })
    .await
}

/// Every 30 s: AgentPulse's own alerts. Nothing is evaluated during quiet hours, so a budget or
/// digest that comes due then arrives afterwards. What was sent is remembered across restarts.
fn spawn_alerter(app: AppHandle, sent_path: PathBuf) {
    std::thread::spawn(move || {
        let mut sent: Vec<String> = std::fs::read_to_string(&sent_path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        loop {
            std::thread::sleep(Duration::from_secs(30));
            let state = app.state::<AppState>();
            let Ok(s) = state.settings.lock().map(|s| s.alerts.clone()) else { continue };
            let off = s.stuck_minutes == 0 && s.daily_budget <= 0.0 && s.monthly_budget <= 0.0 && s.project_budget <= 0.0 && s.limit_percent == 0 && !s.weekly_digest;
            if off || s.quiet_at(ZonedDateTime::now().time()) {
                continue;
            }
            let Ok(d) = build_dashboard(&state) else { continue };
            let due = {
                let Ok(marks) = state.organize.lock().map(|m| m.clone()) else { continue };
                let Ok(cache) = state.cache.lock() else { continue };
                let requests = stats::dedupe(cache.requests());
                let titles = titles_with_names(&cache, &marks);
                let now = ZonedDateTime::now();
                let input = alerts::Input { requests: &requests, sessions: &d.sessions, limits: &d.limits, titles: &titles, now: &now };
                alerts::due(&s, &input, &sent.iter().cloned().collect())
            };
            if due.is_empty() {
                continue;
            }
            for (key, alert) in due {
                on_alert(&app, &alert);
                sent.push(key);
            }
            sent.drain(..sent.len().saturating_sub(500));
            if let Err(e) = serde_json::to_string(&sent).map_err(|e| e.to_string()).and_then(|t| write_atomic(&sent_path, &t)) {
                eprintln!("[agentpulse] couldn't remember sent alerts: {e}");
            }
        }
    });
}

/// Runs blocking work (file reads, locks the cache) off both the UI and async threads.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&AppState) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>()))
        .await
        .map_err(|e| e.to_string())?
}

/// A session's folder/entrypoint/model (from our own log cache, never from the UI) and
/// whether it's currently running. Only Claude Code sessions can be opened or replied to.
fn session_info(state: &AppState, id: &str) -> Result<(logs::SessionMeta, bool), String> {
    let cache = state.cache.lock().map_err(|e| e.to_string())?;
    let meta = cache.meta().get(id).map(|m| (*m).clone()).ok_or("Unknown session.")?;
    if meta.provider != Provider::Claude {
        return Err(format!("Open and Reply work with Claude Code sessions only. Switch to {} for this one.", meta.provider.label()));
    }
    let running = state
        .states
        .lock()
        .map_err(|e| e.to_string())?
        .get(id)
        .is_some_and(|s| matches!(*s, "working" | "needs_you"));
    Ok((meta, running))
}

/// Focus the session in VS Code, or resume it in a new terminal.
#[tauri::command]
async fn open_session(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        let (m, running) = session_info(s, &id)?;
        mark_checked(s, &id);
        actions::open_session(&id, &m.cwd, &m.entrypoint, running)
    })
    .await
}

/// Starts one task in several agents at once, each in its own git worktree on its own branch.
/// The UI sends a project name, the task and the agents; the folder comes from our log index and
/// must be a git repository with nothing uncommitted, so every agent starts from the same code.
#[tauri::command]
async fn bakeoff_start(app: AppHandle, project: String, task: String, agents: Vec<actions::StartAgent>) -> Result<bakeoff::Bakeoff, String> {
    blocking(app, move |state| {
        let mut chosen: Vec<actions::StartAgent> = Vec::new();
        for a in agents {
            if !chosen.contains(&a) {
                chosen.push(a);
            }
        }
        if !(2..=3).contains(&chosen.len()) {
            return Err("Pick two or three agents to compare.".into());
        }
        let brief = starter::task_brief(&task)?;
        let folder = project_folder(state, &project)?.ok_or("This project's folder is unknown.")?;
        let dir = starter::existing_dir(&folder)?;
        let dir_text = dir.to_string_lossy().into_owned();
        let top = actions::git_in(&dir_text, &["rev-parse", "--show-toplevel"]).map_err(|_| "This project isn't a git repository.".to_string())?;
        let repo = starter::existing_dir(top.trim())?;
        let repo_text = repo.to_string_lossy().into_owned();
        if !actions::git_in(&repo_text, &["status", "--porcelain"])?.trim().is_empty() {
            return Err("This project has uncommitted changes. Commit or stash them first, so every agent starts from the same code.".into());
        }
        let base = actions::git_in(&repo_text, &["rev-parse", "HEAD"]).map_err(|_| "This repository has no commit yet.".to_string())?.trim().to_string();
        let exes = chosen.iter().map(|a| actions::agent_available(*a)).collect::<Result<Vec<_>, _>>()?;

        let id = bakeoff::new_id();
        let mut runs: Vec<bakeoff::Run> = Vec::new();
        let mut failures: Vec<String> = Vec::new();
        for (agent, exe) in chosen.iter().zip(&exes) {
            let (branch, path) = bakeoff::run_names(&repo, &id, agent.id());
            let path_text = path.to_string_lossy().into_owned();
            let started = actions::git_in(&repo_text, &["worktree", "add", "-q", "-b", &branch, &path_text, &base])
                .and_then(|_| starter::prepare_as(&path, bakeoff::TASK_FILE, &brief))
                .and_then(|_| actions::start_agent(*agent, exe, &path, bakeoff::TASK_LAUNCH_LINE));
            match started {
                Ok(()) => runs.push(bakeoff::Run { agent: agent.id().into(), branch, path: path_text }),
                Err(e) => {
                    let _ = actions::git_in(&repo_text, &["worktree", "remove", "--force", &path_text]);
                    let _ = actions::git_in(&repo_text, &["branch", "-D", &branch]);
                    failures.push(format!("{}: {e}", agent.id()));
                }
            }
        }
        if runs.is_empty() {
            return Err(failures.join("; "));
        }
        let b = bakeoff::Bakeoff {
            id,
            task: task.trim().chars().take(120).collect(),
            repo: repo_text,
            base,
            created: Timestamp::now().to_string(),
            runs,
            kept: None,
        };
        let mut all = bakeoff::load(&state.bakeoff_path);
        all.insert(0, b.clone());
        bakeoff::save(&state.bakeoff_path, &all)?;
        Ok(b)
    })
    .await
}

#[derive(serde::Serialize)]
struct RunView {
    agent: String,
    branch: String,
    path: String,
    exists: bool,
    /// working | needs_you | done | idle | "" (no session found yet)
    state: String,
    sessions: usize,
    cost: f64,
    credits: Option<f64>,
    active_secs: i64,
    requests: u64,
    files: u32,
    insertions: u32,
    deletions: u32,
}

#[derive(serde::Serialize)]
struct BakeoffView {
    #[serde(flatten)]
    record: bakeoff::Bakeoff,
    runs_view: Vec<RunView>,
}

fn same_dir(a: &str, b: &str) -> bool {
    let n = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    n(a) == n(b)
}

/// Every bake-off with, per run: the agent's state, spend and time (from its sessions in that
/// worktree) and how much its code differs from the starting commit.
#[tauri::command]
async fn bakeoff_list(app: AppHandle) -> Result<Vec<BakeoffView>, String> {
    blocking(app, |state| {
        let all = bakeoff::load(&state.bakeoff_path);
        if all.is_empty() {
            return Ok(vec![]);
        }
        let rows = all_sessions(state)?;
        let cwds: Vec<(String, String)> = state.cache.lock().map_err(|e| e.to_string())?.meta().iter().map(|(id, m)| (id.to_string(), m.cwd.clone())).collect();
        let states = state.states.lock().map_err(|e| e.to_string())?.clone();
        Ok(all
            .into_iter()
            .map(|b| {
                let runs_view = b
                    .runs
                    .iter()
                    .map(|r| {
                        let ids: Vec<&str> = cwds.iter().filter(|(_, c)| same_dir(c, &r.path)).map(|(id, _)| id.as_str()).collect();
                        let mine: Vec<&stats::SessionRow> = rows.iter().filter(|x| ids.contains(&x.id.as_str())).collect();
                        let live = ids.iter().filter_map(|id| states.get(*id)).copied();
                        let st = ["needs_you", "working", "done", "idle"].into_iter().find(|w| live.clone().any(|s| s == *w)).unwrap_or("");
                        let exists = std::path::Path::new(&r.path).is_dir();
                        let (files, insertions, deletions) = if exists { bakeoff::parse_shortstat(&actions::git_in(&r.path, &["diff", "--shortstat", &b.base]).unwrap_or_default()) } else { (0, 0, 0) };
                        RunView {
                            agent: r.agent.clone(),
                            branch: r.branch.clone(),
                            path: r.path.clone(),
                            exists,
                            state: st.into(),
                            sessions: mine.len(),
                            cost: mine.iter().filter(|x| x.provider != Provider::Copilot).map(|x| x.cost).sum(),
                            credits: mine.iter().filter_map(|x| x.ai_credits.as_ref().map(|c| c.used)).reduce(|a, c| a + c),
                            active_secs: mine.iter().map(|x| x.active_secs).sum(),
                            requests: mine.iter().map(|x| x.requests).sum(),
                            files,
                            insertions,
                            deletions,
                        }
                    })
                    .collect();
                BakeoffView { record: b, runs_view }
            })
            .collect())
    })
    .await
}

/// Opens one run's folder in VS Code. The folder is looked up from our own record by id and agent.
#[tauri::command]
async fn bakeoff_open(app: AppHandle, id: String, agent: String) -> Result<(), String> {
    blocking(app, move |state| {
        let all = bakeoff::load(&state.bakeoff_path);
        let b = all.iter().find(|b| b.id == id).ok_or("Unknown comparison.")?;
        let r = b.runs.iter().find(|r| r.agent == agent && bakeoff::removable(b, r)).ok_or("Unknown run.")?;
        actions::open_folder_in_vscode(&r.path)
    })
    .await
}

/// Keeps one run's branch and removes the others (folders and branches); or, with no agent, all of
/// them. Only folders and branches this feature created, by name, are ever removed. Work in a
/// removed folder that was never committed is lost, which is why the UI asks first.
#[tauri::command]
async fn bakeoff_finish(app: AppHandle, id: String, keep: Option<String>) -> Result<String, String> {
    blocking(app, move |state| {
        let mut all = bakeoff::load(&state.bakeoff_path);
        let at = all.iter().position(|b| b.id == id).ok_or("Unknown comparison.")?;
        let b = all[at].clone();
        if let Some(k) = &keep {
            if !b.runs.iter().any(|r| &r.agent == k) {
                return Err("Unknown run.".into());
            }
        }
        for r in b.runs.iter().filter(|r| keep.as_deref() != Some(r.agent.as_str())) {
            if !bakeoff::removable(&b, r) {
                continue;
            }
            let _ = actions::git_in(&b.repo, &["worktree", "remove", "--force", &r.path]);
            let _ = actions::git_in(&b.repo, &["branch", "-D", &r.branch]);
        }
        let _ = actions::git_in(&b.repo, &["worktree", "prune"]);
        let message = match &keep {
            Some(k) => {
                let r = b.runs.iter().find(|r| &r.agent == k).ok_or("Unknown run.")?;
                all[at].kept = Some(k.clone());
                all[at].runs.retain(|x| &x.agent == k);
                format!("git -C \"{}\" merge --no-ff {}", b.repo, r.branch)
            }
            None => {
                all.remove(at);
                String::new()
            }
        };
        bakeoff::save(&state.bakeoff_path, &all)?;
        Ok(message)
    })
    .await
}

/// What changed in the session's project folder (git diff against HEAD), for the Review screen.
/// The folder comes from our log index, never from the UI.
#[tauri::command]
async fn session_diff(app: AppHandle, id: String) -> Result<actions::Changes, String> {
    blocking(app, move |s| {
        let cwd = s.cache.lock().map_err(|e| e.to_string())?.meta().get(id.as_str()).map(|m| m.cwd.clone()).ok_or("Unknown session.")?;
        actions::git_changes(&cwd)
    })
    .await
}

/// Marks one finished session as checked (it leaves the "new" count).
#[tauri::command]
fn mark_session_checked(state: TauriState<'_, AppState>, id: String) {
    mark_checked(&state, &id);
}

#[derive(serde::Serialize)]
struct ShortcutInfo {
    action: &'static str,
    keys: &'static str,
    /// Registered with Windows. False when another program already owns the combination.
    active: bool,
}

/// The system-wide keyboard shortcuts, for the Settings page.
#[tauri::command]
fn shortcuts(app: AppHandle) -> Vec<ShortcutInfo> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let g = app.global_shortcut();
    vec![
        ShortcutInfo { action: "Show or hide the floating widget", keys: WIDGET_HOTKEY, active: g.is_registered(WIDGET_HOTKEY) },
        ShortcutInfo { action: "Jump to the session that is waiting for you", keys: JUMP_HOTKEY, active: g.is_registered(JUMP_HOTKEY) },
    ]
}

/// Resumes a session that stopped on a usage limit, once the limit's window is over. The UI sends
/// only the id; whether the session really stopped on a limit, and whether it has reset, is
/// checked here from the log. The message is fixed and the permission mode is the plain default.
#[tauri::command]
async fn continue_after_limit(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        let (m, _) = session_info(s, &id)?;
        let hit = m.limit_hit.as_ref().filter(|h| m.last_ts.is_none_or(|t| h.at >= t)).ok_or("This session didn't stop on a usage limit.")?;
        if hit.resets_at.is_some_and(|t| t > Timestamp::now()) {
            return Err("The limit hasn't reset yet.".into());
        }
        mark_checked(s, &id);
        actions::start_reply(&s.replies, &id, &m.cwd, m.model.as_deref(), "Continue where you left off.", "default")
    })
    .await
}

/// Brings up the session's project where it lives (VS Code, or the Visual Studio window), for any
/// agent (widget row click, Codex/Copilot cards). The folder comes from our log index, never from the UI.
#[tauri::command]
async fn focus_session(app: AppHandle, id: String) -> Result<(), String> {
    let handle = app.clone();
    blocking(app, move |s| {
        focus(s, &id)?;
        if s.nav.lock().is_ok_and(|n| n.is_some()) {
            show_main(&handle);
        }
        Ok(())
    })
    .await
}

/// Send a follow-up to a finished/idle session via Claude Code's headless mode.
#[tauri::command]
async fn send_reply(app: AppHandle, id: String, message: String, mode: String) -> Result<(), String> {
    blocking(app, move |s| {
        let (m, running) = session_info(s, &id)?;
        if running {
            return Err("This session is busy. Wait until it's done.".into());
        }
        if local::chat_model(None, m.model.as_deref()).is_some() {
            return Err("This chat ran on a local model. Continue it from the Workspace.".into());
        }
        actions::start_reply(&s.replies, &id, &m.cwd, m.model.as_deref(), &message, &mode)
    })
    .await
}

#[derive(serde::Serialize)]
struct LocalView {
    #[serde(flatten)]
    status: local::Status,
    shown: Vec<String>,
}

fn show_local(state: &AppState, name: &str, on: bool) -> Result<(), String> {
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    let mut next = settings.clone();
    next.local_models.retain(|n| n != name);
    if on {
        next.local_models.push(name.to_string());
    }
    settings::save(&state.settings_path, &next)?;
    *settings = next;
    Ok(())
}

#[tauri::command]
async fn local_status(state: TauriState<'_, AppState>) -> Result<LocalView, String> {
    let shown = state.settings.lock().map_err(|e| e.to_string())?.local_models.clone();
    Ok(LocalView { status: local::status().await, shown })
}

#[tauri::command]
async fn local_search(query: String) -> Result<Vec<local::Found>, String> {
    local::search(&query).await
}

#[tauri::command]
fn local_pull(app: AppHandle, name: String) -> Result<(), String> {
    local::begin_pull(&name)?;
    tauri::async_runtime::spawn(async move {
        if local::run_pull(name.clone()).await {
            let _ = show_local(&app.state::<AppState>(), &name, true);
        }
    });
    Ok(())
}

#[tauri::command]
fn local_cancel(pause: bool) {
    local::stop_pull(pause);
}

#[tauri::command]
async fn local_show(app: AppHandle, name: String, on: bool) -> Result<(), String> {
    if on {
        local::prepare(&name).await?;
    }
    show_local(&app.state::<AppState>(), &name, on)
}

#[tauri::command]
async fn local_load(name: String, on: bool) -> Result<(), String> {
    local::load(&name, on).await
}

#[tauri::command]
async fn local_warm(name: String) -> Result<(), String> {
    local::warm(&name).await
}

#[tauri::command]
async fn local_remove(app: AppHandle, name: String) -> Result<(), String> {
    local::remove(&name).await?;
    show_local(&app.state::<AppState>(), &name, false)
}

#[tauri::command]
async fn local_open(app: AppHandle, library: bool) -> Result<(), String> {
    blocking(app, move |_| actions::open_ollama(library)).await
}

#[tauri::command]
fn cancel_reply(state: TauriState<'_, AppState>, id: String) {
    state.replies.cancel(&id);
}

#[tauri::command]
fn dismiss_reply(state: TauriState<'_, AppState>, id: String) {
    state.replies.dismiss(&id);
}

/// Only a safety net for a microphone left open by mistake; a dictation can last as long as needed.
const VOICE_MAX_HOLD: Duration = Duration::from_secs(3600);

fn ensure_voice_overlay(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window("voice") {
        return Some(existing);
    }
    tauri::WebviewWindowBuilder::new(app, "voice", tauri::WebviewUrl::App("index.html".into()))
        .title("Jharoka voice")
        .inner_size(440.0, 118.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .focusable(false)
        .build()
        .map_err(|e| eprintln!("[agentpulse] voice indicator: {e}"))
        .ok()
}

const VOICE_OVERLAY_WIDTH: f64 = 440.0;
const VOICE_OVERLAY_HEIGHT: f64 = 118.0;

fn place_voice_overlay(app: &AppHandle, height: f64) {
    let Some(overlay) = app.get_webview_window("voice") else { return };
    let Ok(Some(monitor)) = app.primary_monitor() else { return };
    let scale = monitor.scale_factor();
    let (origin, area) = (monitor.position(), monitor.size());
    let (width, tall, margin) = ((VOICE_OVERLAY_WIDTH * scale) as i32, (height * scale) as i32, (96.0 * scale) as i32);
    let _ = overlay.set_size(tauri::LogicalSize::new(VOICE_OVERLAY_WIDTH, height));
    let _ = overlay.set_position(tauri::PhysicalPosition::new(origin.x + (area.width as i32 - width) / 2, origin.y + area.height as i32 - tall - margin));
}

pub(crate) fn show_voice_overlay(app: &AppHandle) {
    if app.try_state::<AppState>().is_some_and(|s| s.voice.view().dictation_target.is_some()) {
        if let Some(overlay) = app.get_webview_window("voice") {
            let _ = overlay.hide();
        }
        return;
    }
    let Some(overlay) = ensure_voice_overlay(app) else { return };
    place_voice_overlay(app, VOICE_OVERLAY_HEIGHT);
    let _ = overlay.show();
}

fn speak_view(app: &AppHandle, view: &voice::View) {
    let state = app.state::<AppState>();
    let Ok((speak, follow_up)) = state.settings.lock().map(|s| (s.speak.clone(), s.voice.follow_up && s.voice.enabled)) else { return };
    if speak.enabled && speak.replies {
        if let Some(line) = voice::spoken(view) {
            state.tts.speak(&line, &speak, &state.piper);
            if follow_up && view.phase == voice::Phase::Ready && view.confirm && !view.hold {
                open_follow_up(app, view.seq);
            }
        }
    }
}

/// After Jharoka asks a question out loud, the microphone opens once it has finished speaking,
/// for one short answer. Never after a statement, at most twice in a row, and only when the
/// question is still waiting.
fn open_follow_up(app: &AppHandle, seq: u64) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let state = handle.state::<AppState>();
        std::thread::sleep(Duration::from_millis(300));
        if !state.tts.wait_quiet(Duration::from_secs(20)) || state.voice.view().seq != seq || !state.voice.start_follow_up() {
            return;
        }
        let focused = handle.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
        if state.voice.begin(true, focused, voice_live(&state), voice_auto_stop(&state)).is_ok() {
            show_voice_overlay(&handle);
        }
    });
}

#[tauri::command]
async fn tts_voices(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(app, |_| Ok(actions::installed_voices())).await
}

#[tauri::command]
async fn tts_test(app: AppHandle, speak: settings::SpeakSettings) -> Result<(), String> {
    settings::validate_speak(&speak)?;
    blocking(app, move |state| state.tts.speak_checked("This is how Jharoka sounds.", &speak, &state.piper)).await
}

#[tauri::command]
fn tts_status(state: TauriState<'_, AppState>) -> piper::Status {
    state.piper.status()
}

#[tauri::command]
async fn tts_install(state: TauriState<'_, AppState>, voice: String) -> Result<(), String> {
    let piper = state.piper.clone();
    piper.install(&voice).await
}

#[tauri::command]
fn tts_remove(state: TauriState<'_, AppState>) -> Result<(), String> {
    state.tts.stop();
    state.piper.remove()
}

#[tauri::command]
fn tts_stop(state: TauriState<'_, AppState>) {
    state.tts.stop();
}

#[tauri::command]
fn task_read_aloud(state: TauriState<'_, AppState>, id: String) -> Result<(), String> {
    let text = state.tasks.reply_text(&id)?.ok_or("There is no reply to read yet.")?;
    let speak = state.settings.lock().map_err(|e| e.to_string())?.speak.clone();
    state.tts.speak(&tts::reply_excerpt(&text), &speak, &state.piper);
    Ok(())
}

fn spawn_voice_worker(app: AppHandle, keys: std::sync::mpsc::Receiver<bool>) {
    std::thread::spawn(move || {
        let end = |state: &AppState| {
            let (model, projects) = (state.settings.lock().map(|s| s.voice.model.clone()).unwrap_or_default(), assistant::project_names(state));
            state.voice.set_recent(state.memory.lock().ok().and_then(|m| m.last(Timestamp::now()).map(|r| r.project.clone())));
            state.voice.set_auto_start(state.settings.lock().is_ok_and(|s| s.voice.auto_start));
            state.voice.end(state.speech.clone(), model, projects, assistant::callbacks(&app));
        };
        let (mut down, mut last) = (false, std::time::Instant::now());
        loop {
            let state = app.state::<AppState>();
            match keys.recv_timeout(Duration::from_secs(1)) {
                Ok(pressed) => {
                    let repeat = pressed && down && last.elapsed() < Duration::from_secs(1);
                    (down, last) = (pressed, std::time::Instant::now());
                    if repeat {
                        continue;
                    }
                    let toggle = state.settings.lock().is_ok_and(|s| s.voice.mode == "toggle");
                    let listening = state.voice.listening_for().is_some();
                    match (toggle, pressed, listening) {
                        (false, true, _) | (true, true, false) => {
                            state.tts.stop();
                            state.voice.key_pressed();
                            let focused = app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
                            let live = voice_live(&state);
                            let stop = if toggle { voice_auto_stop(&state) } else { None };
                            let _ = state.voice.begin(toggle, focused, live, stop);
                            show_voice_overlay(&app);
                        }
                        (false, false, _) | (true, true, true) => end(&state),
                        (true, false, _) => {}
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if state.voice.listening_for().is_some_and(|held| held > VOICE_MAX_HOLD) {
                        end(&state);
                    }
                    if !matches!(state.voice.view().phase, voice::Phase::Listening | voice::Phase::Working) {
                        state.speech.rest();
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

fn apply_voice_hotkey(app: &AppHandle) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let state = app.state::<AppState>();
    let wanted = state.settings.lock().map_err(|e| e.to_string())?.voice.clone();
    let mut current = state.voice_key.lock().map_err(|e| e.to_string())?;
    if let Some(old) = current.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if !wanted.enabled {
        state.voice.cancel();
        return Ok(());
    }
    if [WIDGET_HOTKEY, JUMP_HOTKEY].iter().any(|k| k.eq_ignore_ascii_case(&wanted.hotkey)) {
        return Err("That key combination is already used for another Jharoka shortcut.".into());
    }
    app.global_shortcut()
        .on_shortcut(wanted.hotkey.as_str(), |app, _, event| {
            let _ = app.state::<AppState>().voice_keys.send(event.state == ShortcutState::Pressed);
        })
        .map_err(|_| "Another program is already using that key combination.".to_string())?;
    *current = Some(wanted.hotkey);
    let handle = app.clone();
    std::thread::spawn(move || {
        ensure_voice_overlay(&handle);
    });
    Ok(())
}

#[derive(serde::Serialize)]
struct VoiceStatus {
    #[serde(flatten)]
    speech: speech::Status,
    hotkey_active: bool,
}

#[tauri::command]
fn voice_status(state: TauriState<'_, AppState>) -> VoiceStatus {
    VoiceStatus { speech: state.speech.status(), hotkey_active: state.voice_key.lock().is_ok_and(|k| k.is_some()) }
}

/// Downloads the speech engine and the chosen model after the user clicks. Both are checked
/// against checksums pinned in the app before they are used.
#[tauri::command]
async fn voice_install(state: TauriState<'_, AppState>, model: String) -> Result<(), String> {
    let speech = state.speech.clone();
    speech.install(&model).await
}

#[tauri::command]
fn voice_remove(state: TauriState<'_, AppState>) -> Result<(), String> {
    state.speech.remove_models()
}

#[tauri::command]
fn voice_state(app: AppHandle) -> voice::View {
    app.try_state::<AppState>().map_or_else(voice::idle, |state| state.voice.view())
}

/// The on-screen "hold to talk" button: the same path as the hotkey, so it can be tried without it.
#[tauri::command]
fn voice_hold(state: TauriState<'_, AppState>, down: bool) -> Result<(), String> {
    if !state.settings.lock().is_ok_and(|s| s.voice.enabled) {
        return Err("Turn voice input on in Settings first.".into());
    }
    state.voice_keys.send(down).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_microphone_settings() -> Result<(), String> {
    actions::open_microphone_settings()
}

#[tauri::command]
fn voice_context(state: TauriState<'_, AppState>, project: Option<String>, local: bool) {
    state.voice.set_context(project, local);
}

#[tauri::command]
fn voice_compose(state: TauriState<'_, AppState>, on: bool) {
    state.voice.set_compose(on);
}

#[tauri::command]
fn voice_sticky(state: TauriState<'_, AppState>, on: bool) {
    state.voice.set_sticky(on);
}

#[derive(serde::Serialize)]
struct VoiceSession {
    project: String,
    minutes: i64,
}

/// The project a spoken conversation would continue in, if one finished lately.
#[tauri::command]
fn voice_session(state: TauriState<'_, AppState>) -> Option<VoiceSession> {
    let now = Timestamp::now();
    state.memory.lock().ok().and_then(|m| m.last(now).map(|r| VoiceSession { project: r.project.clone(), minutes: now.duration_since(r.at).as_secs() / 60 }))
}

/// Starts over: forgets the picture list, what was said and what finished, and stops speaking.
#[tauri::command]
fn voice_new_session(app: AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.voice.cancel();
        state.voice.set_recent(None);
        state.tts.stop();
        assistant::clear_pics(&state);
        smart::forget();
        if let Ok(mut d) = state.draft.lock() {
            d.clear();
        }
        if let Ok(mut e) = state.chat_extra.lock() {
            e.clear();
        }
        state.voice.set_chat(None);
        if let Ok(mut m) = state.memory.lock() {
            m.clear();
        }
    }
}

#[tauri::command]
fn voice_dictation(state: TauriState<'_, AppState>, target: Option<String>) {
    state.voice.set_dictation(target);
}

#[tauri::command]
fn voice_clear(app: AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.voice.cancel();
        state.tts.stop();
    }
}

fn notify_task_waiting(app: &AppHandle, project: &str, pending: &workspace::Pending) {
    let detail: String = pending.detail.lines().next().unwrap_or("").chars().take(120).collect();
    let by_voice = pending.voice_ok && app.state::<AppState>().follow.lock().is_ok_and(|f| f.as_deref() == Some(project));
    let title = if pending.kind == "question" { format!("{project}: Claude has a question") } else if by_voice { format!("{project}: your OK is needed (say allow or deny)") } else { format!("{project}: your OK is needed") };
    let alert = events::Alert {
        kind: AlertKind::NeedsYou,
        project: project.to_string(),
        title,
        body: format!("{}: {detail}", pending.summary),
        session: String::new(),
        took_secs: None,
    };
    on_alert(app, &alert);
    if app.state::<AppState>().follow.lock().is_ok_and(|f| f.as_deref() == Some(project)) {
        show_voice_overlay(app);
        if by_voice {
            open_answer(app, true);
        }
    }
}

/// The live preview of the words heard so far, or nothing when no speech model is installed.
fn voice_live(state: &AppState) -> Option<voice::Live> {
    let chosen = state.settings.lock().map(|s| s.voice.model.clone()).unwrap_or_default();
    if state.speech.live_uses(&chosen) {
        let (speech, projects) = (state.speech.clone(), assistant::project_names(state));
        speech.prime(&chosen, &projects);
        return Some(Arc::new(move |samples: &[i16]| speech.live(&chosen, samples, &projects).map(|t| intent::clean_transcript(&t))) as voice::Live);
    }
    let small = state.speech.has_model("preview");
    (small || state.speech.has_model("fast")).then(|| {
        let (speech, projects) = (state.speech.clone(), assistant::project_names(state));
        Arc::new(move |samples: &[i16]| {
            let text = speech.transcribe(if small { "preview" } else { "fast" }, samples, &projects).ok().map(|t| intent::clean_transcript(&t));
            if !small {
                std::thread::sleep(Duration::from_millis(600));
            }
            text
        }) as voice::Live
    })
}

/// Ends a recording by itself after a pause, only when the owner turned that on.
fn voice_auto_stop(state: &AppState) -> Option<voice::Stop> {
    state.settings.lock().is_ok_and(|s| s.voice.auto_end).then(|| {
        let keys = state.voice_keys.clone();
        Arc::new(move || {
            let _ = keys.send(true);
            let _ = keys.send(false);
        }) as voice::Stop
    })
}

/// After the "needs your OK" line has been spoken, the microphone opens once for "allow" or "deny".
pub(crate) fn open_answer(app: &AppHandle, needs_speech: bool) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let state = handle.state::<AppState>();
        let Ok((speak, follow_up)) = state.settings.lock().map(|s| (s.speak.enabled, s.voice.follow_up && s.voice.enabled)) else { return };
        if !follow_up || (needs_speech && !speak) {
            return;
        }
        std::thread::sleep(Duration::from_millis(700));
        if !state.tts.wait_quiet(Duration::from_secs(20)) || !assistant::still_asked(&handle, needs_speech) || !state.voice.arm_answer() {
            return;
        }
        let focused = handle.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
        if state.voice.begin(true, focused, voice_live(&state), voice_auto_stop(&state)).is_ok() {
            show_voice_overlay(&handle);
        }
    });
}

/// Starts a Claude Code task in a project's folder. The UI sends the project name and the task;
/// the folder comes from our log index, never from the UI.
#[tauri::command]
async fn task_start(app: AppHandle, project: String, prompt: String, resume: Option<String>, model: Option<String>, effort: Option<String>, images: Vec<images::Attachment>, isolate: Option<bool>, lean: Option<bool>, agent: Option<String>, tools: Option<Vec<String>>, plain: Option<bool>, refs: Option<Vec<String>>) -> Result<String, String> {
    let handle = app.clone();
    blocking(app, move |s| {
        let (model, effort) = (model.as_deref().filter(|m| !m.is_empty()), effort.as_deref().filter(|e| !e.is_empty()));
        let (pictures, files) = prepare_for(s, agent.as_deref().unwrap_or("claude"), images)?;
        let picked = refs::resolve(s, &project, &prompt, refs)?;
        let prompt = format!("{prompt}{files}{}", picked.block);
        let options = assistant::NewChat { isolate: isolate == Some(true), lean: lean == Some(true), agent: assistant::Agent::named(agent.as_deref()), tools, plain: plain == Some(true) };
        if let Some(tools) = &options.tools {
            packs::studio::check(tools)?;
        }
        let other = options.agent != assistant::Agent::Claude;
        if options.isolate || options.lean || options.plain || options.tools.is_some() || other {
            if resume.is_some() && (options.isolate || options.lean || options.plain || !(other || options.tools.is_some())) {
                return Err("An isolated copy or a lean start only works for a new chat.".into());
            }
            let id = assistant::start_new_task(&handle, s, &project, &prompt, resume.as_deref(), model, effort, options, &pictures)?;
            return s.tasks.refer(&id, &picked).map(|_| id);
        }
        let id = assistant::start_task(&handle, s, &project, &prompt, resume.as_deref().map(|r| (r, false)), model, effort, &pictures, &[])?;
        s.tasks.refer(&id, &picked).map(|_| id)
    })
    .await
}

#[derive(serde::Serialize)]
struct CheckView {
    id: String,
    command: String,
    approved: bool,
}

#[derive(serde::Serialize)]
struct PacksView {
    preamble_tokens: usize,
    checks: Vec<CheckView>,
    installed: Vec<packs::store::Installed>,
}

fn packs_store(state: &AppState) -> Result<std::path::PathBuf, String> {
    state.settings_path.parent().map(|d| d.join("packs")).ok_or_else(|| "No data folder.".to_string())
}

#[tauri::command]
async fn packs_view(app: AppHandle, project: String) -> Result<PacksView, String> {
    blocking(app, move |s| {
        let packs_on = s.settings.lock().map_err(|e| e.to_string())?.packs.clone();
        let preamble_tokens = packs::estimated_tokens(&packs::preamble(packs_on.no_comments, packs_on.save_tokens)?);
        let store = packs_store(s)?;
        let installed = packs::store::list(&store);
        let Some(folder) = assistant::folder_of(s, &project) else { return Ok(PacksView { preamble_tokens, checks: Vec::new(), installed }) };
        let dir = starter::existing_dir(&folder)?;
        let approved: Vec<String> = packs::checks::approved(&store, &dir).into_iter().map(|(c, _)| c.id).collect();
        let checks = packs::checks::discover(&dir).into_iter().map(|c| CheckView { approved: approved.contains(&c.id), id: c.id, command: c.command }).collect();
        Ok(PacksView { preamble_tokens, checks, installed })
    })
    .await
}

fn offer_pack(state: &AppState, from: std::path::PathBuf) -> Result<packs::store::Preview, String> {
    let preview = packs::store::inspect(&packs_store(state)?, &from)?;
    *state.pack_offer.lock().map_err(|e| e.to_string())? = Some(from);
    Ok(preview)
}

#[tauri::command]
async fn packs_choose(app: AppHandle) -> Result<Option<packs::store::Preview>, String> {
    let handle = app.clone();
    blocking(app, move |s| pick_folder(&handle, "Choose a pack folder").map(|from| offer_pack(s, from)).transpose()).await
}

#[tauri::command]
async fn packs_draft(app: AppHandle, description: String) -> Result<packs::store::Preview, String> {
    blocking(app, move |s| {
        let description = description.trim();
        if description.is_empty() || description.chars().count() > 2000 {
            return Err("Describe the add-on in up to 2,000 characters.".into());
        }
        let reply = actions::claude_oneshot("sonnet", packs::draft::SYSTEM, description, std::time::Duration::from_secs(180))?;
        let dir = packs::draft::write(&packs_store(s)?.join("drafts"), &reply, "You (drafted by AI)")?;
        offer_pack(s, dir)
    })
    .await
}

#[tauri::command]
async fn packs_starter(app: AppHandle, id: String) -> Result<packs::store::Preview, String> {
    blocking(app, move |s| {
        let dir = packs::draft::starter(&packs_store(s)?.join("drafts"), &id)?;
        offer_pack(s, dir)
    })
    .await
}

#[tauri::command]
async fn packs_install(app: AppHandle, hash: String) -> Result<(), String> {
    blocking(app, move |s| {
        let from = s.pack_offer.lock().map_err(|e| e.to_string())?.take().ok_or("Choose the pack again.")?;
        packs::store::install(&packs_store(s)?, &from, &hash)
    })
    .await
}

#[tauri::command]
async fn packs_change(app: AppHandle, id: String, action: String) -> Result<(), String> {
    blocking(app, move |s| packs::store::change(&packs_store(s)?, &id, &action)).await
}

#[tauri::command]
async fn packs_checks(app: AppHandle, project: String, ids: Vec<String>) -> Result<(), String> {
    blocking(app, move |s| {
        let folder = assistant::folder_of(s, &project).ok_or("This project's folder is unknown.")?;
        packs::checks::approve(&packs_store(s)?, &starter::existing_dir(&folder)?, &ids)
    })
    .await
}

#[derive(serde::Serialize)]
struct StudioView {
    studio: packs::studio::Studio,
    tools: Vec<packs::studio::Tool>,
}

#[derive(serde::Serialize)]
struct StudioPlan {
    size: &'static str,
    studio: packs::studio::Studio,
    needs: Vec<packs::studio::Need>,
    chosen: Vec<packs::studio::Tool>,
    base_tokens: usize,
    higgsfield: packs::studio::Outside,
}

#[tauri::command]
async fn studio_view(app: AppHandle) -> Result<StudioView, String> {
    blocking(app, |s| Ok(StudioView { studio: packs::studio::load(&packs_store(s)?), tools: packs::studio::catalog(&s.claude_dir) })).await
}

#[tauri::command]
async fn studio_save(app: AppHandle, studio: packs::studio::Studio) -> Result<packs::studio::Studio, String> {
    blocking(app, move |s| packs::studio::save(&packs_store(s)?, studio)).await
}

#[tauri::command]
async fn studio_get(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        if !plugins::available(&s.claude_dir).iter().any(|p| p.id == id && !p.installed) {
            return Err("That tool is already on this computer, or isn't in your catalog.".into());
        }
        actions::plugin_cli("install", &id)?;
        actions::plugin_cli("disable", &id).map(|_| ())
    })
    .await
}

#[tauri::command]
async fn studio_suggest(app: AppHandle, prompt: String, loaded: Option<Vec<String>>) -> Result<Option<StudioPlan>, String> {
    blocking(app, move |s| {
        let on = s.settings.lock().map_err(|e| e.to_string())?.packs.auto;
        let studio = packs::studio::load(&packs_store(s)?);
        let always = studio.when == "always";
        if !on || studio.when == "never" || prompt.starts_with('/') || !always && loaded.is_none() && packs::size(&prompt) == "small" || always && prompt.split_whitespace().count() < 4 {
            return Ok(None);
        }
        let catalog = packs::studio::catalog(&s.claude_dir);
        let chosen = studio.tools.iter().filter_map(|id| catalog.iter().find(|t| t.id == *id)).cloned().collect();
        let mut needs = packs::studio::suggest(&catalog, &prompt);
        if let Some(loaded) = &loaded {
            needs.retain(|n| !n.options.iter().any(|t| t.always || loaded.contains(&t.name) || studio.tools.contains(&t.id)));
            if needs.is_empty() && !always {
                return Ok(None);
            }
        }
        let packs_on = s.settings.lock().map_err(|e| e.to_string())?.packs.clone();
        let base_tokens = packs::estimated_tokens(&packs::preamble(packs_on.no_comments, packs_on.save_tokens)?) + packs::estimated_tokens(&studio.lines());
        Ok(Some(StudioPlan { size: packs::size(&prompt), needs, studio, chosen, base_tokens, higgsfield: packs::studio::HIGGSFIELD }))
    })
    .await
}

#[tauri::command]
async fn studio_research(app: AppHandle, prompt: String, model: String, effort: String) -> Result<Vec<packs::studio::Idea>, String> {
    blocking(app, move |s| {
        let catalog = packs::studio::catalog(&s.claude_dir);
        let names = catalog.iter().map(|t| t.name.as_str()).collect::<Vec<_>>().join(", ");
        let input = format!("Task:\n{}\n\nCatalog names:\n{names}", prompt.chars().take(2000).collect::<String>());
        packs::studio::ideas(&catalog, &actions::claude_research(&model, &effort, packs::studio::RESEARCH_SYSTEM, &input)?)
    })
    .await
}

#[tauri::command]
async fn studio_exists(app: AppHandle, prompt: String, model: String, effort: String) -> Result<packs::studio::Verdict, String> {
    blocking(app, move |_| {
        let input: String = prompt.chars().take(2000).collect();
        packs::studio::verdict(&actions::claude_research(&model, &effort, packs::studio::EXISTS_SYSTEM, &input)?)
    })
    .await
}

#[tauri::command]
async fn studio_improve(app: AppHandle, project: String, prompt: String, agent: String, model: String, effort: String, session: Option<String>, choices: String) -> Result<packs::studio::Better, String> {
    blocking(app, move |s| {
        let claude = agent == "claude";
        if !["claude", "codex", "copilot"].contains(&agent.as_str()) || !(model.is_empty() && !claude || actions::valid_assistant_model(&model)) {
            return Err("Unknown model.".into());
        }
        let studio = packs::studio::load(&packs_store(s)?);
        let catalog = packs::studio::catalog(&s.claude_dir);
        let about = match assistant::folder_of(s, &project) {
            Some(folder) => explore::about(&project, &starter::existing_dir(&folder)?),
            None => "Unknown.".to_string(),
        };
        let mut input = format!(
            "Request:\n{}\n\nProject:\n{about}\n\nThe user's standing rules, sent separately so do not repeat them:\n{}",
            prompt.chars().take(packs::studio::MAX_BRIEF_CHARS).collect::<String>(),
            studio.rules.chars().take(1000).collect::<String>(),
        );
        if claude {
            if let Some(id) = &session {
                let messages = messages_of(s, session_files(s)?.get(id), id);
                if let Some(last) = messages.iter().rev().find(|m| m.role == "agent") {
                    let text = last.text.trim();
                    let skip = text.chars().count().saturating_sub(MAX_PEEK_CHARS);
                    input.push_str(&format!("\n\nThis is a follow-up in a running chat, so keep it short. The agent's last reply ended:\n{}", text.chars().skip(skip).collect::<String>()));
                }
            }
        }
        let always = catalog.iter().filter(|t| studio.tools.contains(&t.id)).map(|t| t.name.as_str()).collect::<Vec<_>>().join(", ");
        input.push_str(&format!("\n\nTools the user always adds, include each in your tools:\n{always}\n\nTools:\n{}", packs::studio::listing(&catalog, &prompt)));
        input.push_str(&format!("\n\nChoices for setup:\n{}", choices.chars().take(6000).collect::<String>()));
        let wait = std::time::Duration::from_secs(120);
        let long = prompt.chars().count() > packs::studio::LONG_REQUEST;
        let system = if long { packs::studio::IMPROVE_LONG_SYSTEM } else { packs::studio::IMPROVE_SYSTEM };
        let (reply, used) = if claude {
            actions::claude_counted(&model, &effort, system, &input, wait)?
        } else {
            (actions::agent_oneshot(&agent, &model, &effort, system, &input, wait)?, 0)
        };
        packs::studio::better(&catalog, &reply, used, long.then_some(prompt.as_str()))
    })
    .await
}

/// Starts a new chat with the files waiting on Home and the voice card.
#[tauri::command]
async fn task_start_with_files(app: AppHandle, project: String, prompt: String, model: Option<String>, agent: Option<String>, effort: Option<String>, tools: Option<Vec<String>>, plain: Option<bool>, refs: Option<Vec<String>>) -> Result<String, String> {
    let handle = app.clone();
    blocking(app, move |s| {
        let options = assistant::NewChat { isolate: false, lean: false, agent: assistant::Agent::named(agent.as_deref()), tools, plain: plain == Some(true) };
        if let Some(tools) = &options.tools {
            packs::studio::check(tools)?;
        }
        let model = model.as_deref().filter(|m| !m.is_empty());
        let effort = effort.as_deref().filter(|e| !e.is_empty());
        let picked = refs::resolve(s, &project, &prompt, refs)?;
        let prompt = format!("{prompt}{}", picked.block);
        let id = assistant::with_waiting_files(s, &prompt, |prompt, images| assistant::start_new_task(&handle, s, &project, prompt, None, model, effort, options, images))?;
        s.tasks.refer(&id, &picked).map(|_| id)
    })
    .await
}

fn finished_copy(state: &AppState, id: &str) -> Result<(isolation::Worktree, String), String> {
    let (copy, title, status) = state.tasks.copy_of(id)?;
    if matches!(status, workspace::Status::Working | workspace::Status::Waiting) {
        return Err("Wait until the task has finished, or stop it first.".into());
    }
    state.tasks.stop(id)?;
    Ok((copy, title))
}

#[tauri::command]
async fn task_worktree_accept(app: AppHandle, id: String) -> Result<String, String> {
    blocking(app, move |s| {
        if s.tasks.checks_failed(&id)? {
            return Err("The checks still fail on this copy. Ask the chat to fix them, or discard the copy.".into());
        }
        let (copy, title) = finished_copy(s, &id)?;
        let message = isolation::accept(&copy, &title)?;
        s.tasks.forget(&id)?;
        Ok(message)
    })
    .await
}

#[tauri::command]
async fn task_worktree_discard(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        let (copy, _) = finished_copy(s, &id)?;
        isolation::discard(&copy)?;
        s.tasks.forget(&id)
    })
    .await
}

#[tauri::command]
async fn task_set_model(app: AppHandle, id: String, model: String) -> Result<(), String> {
    blocking(app, move |s| s.tasks.set_model(&id, &model)).await
}

fn pick_folder(app: &AppHandle, title: &str) -> Option<PathBuf> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog().file().set_title(title).blocking_pick_folder().and_then(|p| p.into_path().ok())
}

fn remember_folder(state: &AppState, dir: PathBuf) -> Result<folders::Folder, String> {
    let name = logs::project_name(&dir.to_string_lossy());
    let same = |a: &str, b: &str| a.trim_end_matches(['/', '\\']).eq_ignore_ascii_case(b.trim_end_matches(['/', '\\']));
    if logged_folder(state, &name)?.is_some_and(|known| !same(&known, &dir.to_string_lossy())) {
        return Err(format!("A different project named {name} already exists."));
    }
    let mut list = state.folders.lock().map_err(|e| e.to_string())?;
    let mut next = list.clone();
    let added = folders::add(&mut next, dir)?;
    folders::save(&state.folders_path, &next)?;
    *list = next;
    Ok(added)
}

#[tauri::command]
fn workspace_folders(state: TauriState<'_, AppState>) -> Vec<folders::Folder> {
    state.folders.lock().map(|f| f.clone()).unwrap_or_default()
}

/// Lets the user pick a project folder in the system dialog. Nothing is returned when they cancel.
#[tauri::command]
async fn workspace_add_folder(app: AppHandle) -> Result<Option<folders::Folder>, String> {
    let handle = app.clone();
    blocking(app, move |s| {
        let Some(picked) = pick_folder(&handle, "Choose a project folder") else { return Ok(None) };
        let dir = starter::existing_dir(&picked.to_string_lossy())?;
        remember_folder(s, dir).map(Some)
    })
    .await
}

/// Clones a GitHub repository into a folder the user picks, then lists it as a project. Only
/// https://github.com addresses are accepted; the address is rebuilt from validated parts.
#[tauri::command]
async fn workspace_clone(app: AppHandle, repo: String) -> Result<Option<folders::Folder>, String> {
    let (url, name) = folders::parse_repo(&repo)?;
    let handle = app.clone();
    blocking(app, move |s| {
        if project_folder(s, &name)?.is_some() {
            return Err(format!("A project named {name} already exists."));
        }
        let Some(parent) = pick_folder(&handle, "Choose where to clone into") else { return Ok(None) };
        let target = starter::existing_dir(&parent.to_string_lossy())?.join(&name);
        if target.exists() {
            return Err(format!("{} already exists.", target.display()));
        }
        actions::clone_repo(&url, &target)?;
        remember_folder(s, starter::existing_dir(&target.to_string_lossy())?).map(Some)
    })
    .await
}

/// Takes a folder off the project list. The folder itself is never touched.
#[tauri::command]
fn workspace_forget_folder(state: TauriState<'_, AppState>, name: String) -> Result<(), String> {
    let mut list = state.folders.lock().map_err(|e| e.to_string())?;
    let mut next = list.clone();
    if !folders::remove(&mut next, &name) {
        return Err("That folder isn't on the list.".into());
    }
    folders::save(&state.folders_path, &next)?;
    *list = next;
    Ok(())
}

#[tauri::command]
async fn agent_setup(app: AppHandle, agent: String) -> Result<(), String> {
    match agent.as_str() {
        "copilot" => blocking(app, |_| actions::open_copilot_setup()).await,
        "codex" => blocking(app, |s| actions::open_codex_setup(s.script_path.parent().ok_or("No hooks folder.")?)).await,
        _ => Err("Only Copilot and Codex setup can be opened from here.".into()),
    }
}

#[tauri::command]
fn system_stats(state: TauriState<'_, AppState>) -> Option<system::Stats> {
    state.machine.lock().ok()?.read()
}

#[tauri::command]
fn task_list(state: TauriState<'_, AppState>) -> Vec<workspace::Task> {
    state.tasks.list()
}

fn prepare_for(s: &AppState, agent: &str, files: Vec<images::Attachment>) -> Result<(Vec<images::Image>, String), String> {
    let copies = matches!(agent, "codex" | "copilot").then_some(images::Copies { dir: &s.attachments_dir, pictures: agent == "copilot" });
    images::prepare(files, copies)
}

#[tauri::command]
async fn task_queue(app: AppHandle, id: String, message: String, images: Vec<images::Attachment>, refs: Option<Vec<String>>) -> Result<(), String> {
    blocking(app, move |s| {
        let names: Vec<String> = images.iter().map(|a| a.name.chars().filter(|c| !c.is_control()).take(60).collect()).collect();
        let (pictures, mut files) = prepare_for(s, s.tasks.agent_of(&id)?, images)?;
        let picked = refs::resolve(s, &s.tasks.project_of(&id)?, &message, refs)?;
        files.push_str(&picked.block);
        s.tasks.queue(&id, &message, names, &files, pictures)?;
        s.tasks.refer(&id, &picked)
    })
    .await
}

#[tauri::command]
async fn task_steer(app: AppHandle, id: String, message: String, images: Vec<images::Attachment>, refs: Option<Vec<String>>) -> Result<(), String> {
    blocking(app, move |s| {
        let (pictures, mut files) = prepare_for(s, s.tasks.agent_of(&id)?, images)?;
        let picked = refs::resolve(s, &s.tasks.project_of(&id)?, &message, refs)?;
        files.push_str(&picked.block);
        s.tasks.steer(&id, &format!("{message}{files}"), &pictures)?;
        s.tasks.refer(&id, &picked)
    })
    .await
}

#[tauri::command]
async fn task_interrupt(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| s.tasks.interrupt(&id)).await
}

#[tauri::command]
async fn task_unqueue(app: AppHandle, id: String, index: usize) -> Result<(), String> {
    blocking(app, move |s| s.tasks.unqueue(&id, index)).await
}

#[tauri::command]
async fn task_send(app: AppHandle, id: String, message: String, images: Vec<images::Attachment>, refs: Option<Vec<String>>) -> Result<(), String> {
    blocking(app, move |s| {
        let (pictures, mut files) = prepare_for(s, s.tasks.agent_of(&id)?, images)?;
        let picked = refs::resolve(s, &s.tasks.project_of(&id)?, &message, refs)?;
        files.push_str(&picked.block);
        s.tasks.send(&id, &format!("{message}{files}"), &pictures)?;
        s.tasks.refer(&id, &picked)
    })
    .await
}

/// Answers one permission request of a task. Only a request the task is waiting on can be answered.
#[tauri::command]
async fn task_decide(app: AppHandle, id: String, request_id: String, allow: bool) -> Result<(), String> {
    blocking(app, move |s| {
        s.tasks.decide(&id, &request_id, allow)?;
        s.voice.cancel_answer();
        s.tts.stop();
        Ok(())
    })
    .await
}

#[tauri::command]
fn claude_plugins(state: TauriState<'_, AppState>) -> Vec<plugins::Plugin> {
    plugins::list(&state.claude_dir)
}

#[tauri::command]
fn plugins_available(state: TauriState<'_, AppState>) -> Vec<plugins::Available> {
    plugins::available(&state.claude_dir)
}

#[tauri::command]
async fn plugin_set_enabled(app: AppHandle, id: String, on: bool) -> Result<String, String> {
    blocking(app, move |s| {
        if !plugins::list(&s.claude_dir).iter().any(|p| p.id == id) {
            return Err("That plugin isn't installed.".into());
        }
        actions::plugin_cli(if on { "enable" } else { "disable" }, &id)
    })
    .await
}

#[tauri::command]
async fn plugin_install(app: AppHandle, id: String) -> Result<String, String> {
    blocking(app, move |s| {
        if !plugins::available(&s.claude_dir).iter().any(|p| p.id == id && !p.installed) {
            return Err("That plugin isn't offered by a marketplace Claude Code knows, or is already installed.".into());
        }
        actions::plugin_cli("install", &id)
    })
    .await
}

#[tauri::command]
async fn agent_clis(app: AppHandle) -> Result<Vec<actions::AgentCli>, String> {
    blocking(app, |_| Ok(actions::agent_clis())).await
}

#[tauri::command]
async fn task_remote(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    blocking(app, move |s| {
        s.tasks.set_remote(&id, on)?;
        let mut current = s.settings.lock().map_err(|e| e.to_string())?;
        current.remote_control = on;
        settings::save(&s.settings_path, &current)
    })
    .await
}

#[tauri::command]
async fn task_allow_all(app: AppHandle, id: String, on: Option<bool>) -> Result<(), String> {
    blocking(app, move |s| {
        if on == Some(false) {
            return s.tasks.ask_again(&id);
        }
        s.tasks.allow_all(&id)?;
        s.voice.cancel_answer();
        s.tts.stop();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn task_answer(app: AppHandle, id: String, request_id: String, answers: HashMap<String, String>) -> Result<(), String> {
    blocking(app, move |s| {
        s.tasks.answer(&id, &request_id, &answers)?;
        s.voice.cancel_answer();
        s.tts.stop();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn task_stop(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        s.tasks.stop(&id)
    })
    .await
}

#[tauri::command]
async fn remote_sessions(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(app, |s| Ok(remote::connected(&s.claude_dir, actions::is_agent_process).into_iter().collect())).await
}

/// Reopens a Claude conversation that is not running anywhere in a terminal with Remote Control on.
#[tauri::command]
async fn session_to_phone(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |s| {
        let (m, running) = session_info(s, &id)?;
        if running {
            return Err("This conversation is running right now. Wait until it has finished.".into());
        }
        let title = { let cache = s.cache.lock().map_err(|e| e.to_string())?; cache.titles().get(id.as_str()).map(|t| t.to_string()).unwrap_or_default() };
        actions::resume_on_phone(&id, &m.cwd, &title)
    })
    .await
}

#[tauri::command]
fn task_dismiss(state: TauriState<'_, AppState>, id: String) -> Result<(), String> {
    state.tasks.dismiss(&id)
}

/// Everything the UI shows, computed from logs (cached, incremental) and live hook state.
#[tauri::command]
async fn dashboard(app: AppHandle) -> Result<stats::Dashboard, String> {
    blocking(app, |state| {
        let d = build_dashboard(state)?;
        if let Ok(mut s) = state.states.lock() {
            *s = d.sessions.iter().map(|v| (v.id.clone(), v.state)).collect();
        }
        Ok(d)
    })
    .await
}

fn build_dashboard(state: &AppState) -> Result<stats::Dashboard, String> {
    let mut cache = state.cache.lock().map_err(|e| e.to_string())?;
    refresh(state, &mut cache);
    let live = state.live.lock().map_err(|e| e.to_string())?.clone();
    let now = ZonedDateTime::now();
    let marks = state.organize.lock().map_err(|e| e.to_string())?.clone();
    let titles = titles_with_names(&cache, &marks);
    let mut d = stats::build(cache.requests(), &titles, &cache.meta(), &cache.agents(), &live, &now);
    if let Ok(hidden) = state.hidden.lock() {
        d.sessions.retain(|s| !hidden::is_hidden(&hidden, &s.project));
    }
    d.limits = cache.limits(now.timestamp());
    d.asks = state.tasks.asks();
    if let Ok(snap) = std::fs::read_to_string(&state.claude_limits_path) {
        d.limits.extend(limits::claude(&snap, now.timestamp()));
    }
    if let Ok(probe) = state.claude_probe.lock() {
        let live = |l: &&logs::PlanLimit| l.resets_at.as_deref().is_none_or(|r| r.parse::<Timestamp>().is_ok_and(|t| t > now.timestamp()));
        d.limits.extend(probe.iter().filter(live).cloned());
    }
    if let Ok(probe) = state.codex_probe.lock() {
        let live = |l: &&logs::PlanLimit| l.resets_at.as_deref().is_none_or(|r| r.parse::<Timestamp>().is_ok_and(|t| t > now.timestamp()));
        d.limits.extend(probe.iter().filter(live).cloned());
    }
    d.limits = limits::one_per_window(std::mem::take(&mut d.limits));
    let cal = state.settings.lock().map(|s| s.limits.calibration()).unwrap_or_default();
    let waiting_for_real = !state.claude_probe_tried.load(std::sync::atomic::Ordering::Relaxed) && state.settings.lock().map(|s| !s.limits.claude_probe_off).unwrap_or(false) && actions::claude_available();
    if !waiting_for_real && !d.limits.iter().any(|l| l.provider == logs::Provider::Claude) {
        d.limits.extend(limits::claude_estimate(cache.requests(), &cal, now.timestamp()));
    }
    limits::apply_hits(&mut d.limits, cache.meta().values().filter_map(|m| m.limit_hit.as_ref()), now.timestamp());
    d.claude_calibrated = cal.five_hour_usd > 0.0 || cal.weekly_usd > 0.0;
    d.claude_status = std::fs::read_to_string(state.claude_limits_path.with_file_name("claude-statusline-seen.json"))
        .ok()
        .and_then(|t| limits::status_note(&t));
    let allowance = state.settings.lock().ok().and_then(|s| s.limits.copilot_allowance());
    if let Some(l) = allowance.and_then(|a| limits::copilot(cache.requests(), a, now.timestamp())) {
        d.limits.push(l);
    }
    d.sound_enabled = state.settings.lock().map(|s| s.sound.enabled).unwrap_or(true);
    d.unchecked = state.unchecked.lock().map(|u| u.iter().cloned().collect()).unwrap_or_default();
    d.replies = state.replies.views();
    if let Ok(ap) = state.approvals.lock() {
        d.approvals = stats::approval_views(&ap, &titles);
    }
    d.sources = state
        .roots
        .iter()
        .map(|(dir, p)| stats::SourceView { provider: *p, label: p.label(), path: dir.to_string_lossy().into_owned(), found: dir.is_dir() })
        .collect();
    let background = cache.background(now.timestamp());
    let muted = state.mutes.lock().map_err(|e| e.to_string())?;
    let stopped = state.stopped.lock().map_err(|e| e.to_string())?;
    let meta = cache.meta();
    let in_app: HashSet<String> = state.tasks.list().into_iter().filter(|t| matches!(t.status, workspace::Status::Working | workspace::Status::Waiting)).filter_map(|t| t.session_id).collect();
    for v in &mut d.sessions {
        v.background = background.get(v.id.as_str()).cloned().unwrap_or_default();
        let session = live.get(&v.id).filter(|_| v.entrypoint == "cli");
        v.has_terminal = session.is_some_and(|l| l.terminal.is_some());
        let busy = matches!(v.state, "working" | "needs_you");
        let agent_alive = session.and_then(|l| l.agent_pid).map(actions::is_agent_process);
        let window_open = session.and_then(|l| l.terminal).map(|(w, p)| actions::terminal_open(w, p));
        let stopped_at = stopped.get(&v.id).copied();
        if agent_alive == Some(false) || window_open == Some(false) || stopped_at.is_some() {
            v.background.clear();
        }
        if busy && stopped_at.is_some_and(|at| v.last_active.parse::<Timestamp>().is_ok_and(|t| t <= at + jiff::SignedDuration::from_secs(5))) {
            v.closed = Some("stopped");
        } else if busy && (agent_alive == Some(false) || (agent_alive.is_none() && window_open == Some(false))) {
            v.closed = Some("closed");
        } else if busy && v.entrypoint == "sdk-cli" && v.agents_running == 0 && !in_app.contains(&v.id) {
            v.closed = Some("closed");
        } else if busy && v.provider == logs::Provider::Claude && agent_alive.is_none() && window_open.is_none() && v.last_active.parse::<Timestamp>().is_ok_and(|t| stats::quiet_too_long(t, now.timestamp(), v.background.len() + v.agents_running)) {
            v.closed = Some("quiet");
        }
        let launched = meta.get(v.id.as_str()).is_some_and(|m| m.last_prompt.contains(starter::BRIEF_FILE));
        v.can_stop = busy && v.closed.is_none() && (agent_alive == Some(true) || (agent_alive.is_none() && v.entrypoint == "cli" && launched));
        if v.closed.is_some() {
            v.state = "idle";
            v.message.clear();
            v.state_since = None;
            v.has_terminal = false;
        }
        v.muted = [("session", &v.id), ("project", &v.project)]
            .into_iter()
            .find(|(kind, name)| mutes::active(&muted, &format!("{kind}:{name}"), now.timestamp()))
            .map(|(kind, _)| kind);
    }
    d.needs_you = d.sessions.iter().filter(|s| s.state == "needs_you").count();
    d.working = d.sessions.iter().filter(|s| s.state == "working").count();
    Ok(d)
}

/// Is this alert about something the user muted? The hook names the folder it is in now, the board
/// the folder the session started in: either one counts.
fn is_muted(state: &AppState, alert: &events::Alert) -> bool {
    let started_in = state
        .cache
        .lock()
        .ok()
        .and_then(|c| c.meta().get(alert.session.as_str()).map(|m| logs::project_name(&m.cwd)))
        .unwrap_or_default();
    let keys = [format!("session:{}", alert.session), format!("project:{}", alert.project), format!("project:{started_in}")];
    state.mutes.lock().is_ok_and(|m| keys.iter().any(|k| mutes::active(&m, k, Timestamp::now())))
}

#[tauri::command]
fn project_hide(state: TauriState<'_, AppState>, name: String) -> Result<(), String> {
    let mut list = state.hidden.lock().map_err(|e| e.to_string())?;
    let mut next = list.clone();
    hidden::hide(&mut next, &name)?;
    write_atomic(&state.hidden_path, &serde_json::to_string(&next).map_err(|e| e.to_string())?)?;
    *list = next;
    Ok(())
}

#[tauri::command]
fn project_show(state: TauriState<'_, AppState>, name: String) -> Result<(), String> {
    let mut list = state.hidden.lock().map_err(|e| e.to_string())?;
    let mut next = list.clone();
    hidden::show(&mut next, &name);
    write_atomic(&state.hidden_path, &serde_json::to_string(&next).map_err(|e| e.to_string())?)?;
    *list = next;
    Ok(())
}

#[tauri::command]
fn project_links(state: TauriState<'_, AppState>) -> Result<Vec<links::Link>, String> {
    Ok(state.links.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
fn project_link(state: TauriState<'_, AppState>, a: String, b: String, on: bool) -> Result<Vec<links::Link>, String> {
    let mut list = state.links.lock().map_err(|e| e.to_string())?;
    let mut next = list.clone();
    if on {
        links::add(&mut next, &a, &b)?;
    } else {
        links::remove(&mut next, &a, &b);
    }
    write_atomic(&state.links_path, &serde_json::to_string(&next).map_err(|e| e.to_string())?)?;
    *list = next.clone();
    Ok(next)
}

#[tauri::command]
fn project_groups(state: TauriState<'_, AppState>) -> groups::Groups {
    groups::load(&state.groups_path)
}

#[tauri::command]
fn group_rename(state: TauriState<'_, AppState>, key: String, label: String) -> Result<groups::Groups, String> {
    let mut g = groups::load(&state.groups_path);
    groups::rename(&mut g, &key, &label)?;
    write_atomic(&state.groups_path, &serde_json::to_string(&g).map_err(|e| e.to_string())?)?;
    Ok(g)
}

#[tauri::command]
fn group_move(state: TauriState<'_, AppState>, project: String, key: String) -> Result<groups::Groups, String> {
    let mut g = groups::load(&state.groups_path);
    groups::assign(&mut g, &project, &key)?;
    write_atomic(&state.groups_path, &serde_json::to_string(&g).map_err(|e| e.to_string())?)?;
    Ok(g)
}

/// Mutes (`minutes` 0 = until unmuted) or unmutes (`minutes` null) a session or project.
#[tauri::command]
fn set_mute(state: TauriState<'_, AppState>, key: String, minutes: Option<u32>) -> Result<(), String> {
    let mut m = state.mutes.lock().map_err(|e| e.to_string())?;
    mutes::set(&mut m, key, minutes, Timestamp::now())?;
    write_atomic(&state.mutes_path, &serde_json::to_string(&*m).map_err(|e| e.to_string())?)
}

/// Files a Claude session's edit tools touched, sub-agents included. Folder paths are shortened to
/// the project. The id only selects among files AgentPulse already knows.
#[tauri::command]
async fn session_changes(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    blocking(app, move |state| {
        let cwd = cwd_of(state, &id)?;
        let files = edit_logs(state, &session_files(state)?, &id)?;
        Ok(transcript::changed_files(&files, None).into_iter().map(|p| shorten(&cwd, p)).collect())
    })
    .await
}

/// The Claude log files whose edit tools belong to a session, sub-agents included.
fn edit_logs(state: &AppState, all: &HashMap<String, Vec<(PathBuf, Provider)>>, id: &str) -> Result<Vec<PathBuf>, String> {
    let mut files = state.cache.lock().map_err(|e| e.to_string())?.subagent_files(id);
    files.splice(0..0, all.get(id).into_iter().flatten().filter(|(_, p)| *p == Provider::Claude).map(|(f, _)| f.clone()));
    Ok(files)
}

fn cwd_of(state: &AppState, id: &str) -> Result<String, String> {
    Ok(state.cache.lock().map_err(|e| e.to_string())?.meta().get(id).map(|m| m.cwd.clone()).unwrap_or_default())
}

/// Paths inside the session's folder are shown relative to it.
fn shorten(cwd: &str, path: String) -> String {
    match path.strip_prefix(cwd).filter(|_| !cwd.is_empty()) {
        Some(rest) if rest.starts_with(['/', '\\']) => rest[1..].to_string(),
        _ => path,
    }
}

/// The playbook plus the user's answers as one prompt, for "Copy prompt".
#[tauri::command]
fn start_prompt(app: AppHandle, answers: starter::Answers) -> Result<String, String> {
    Ok(with_rules(&app, starter::brief(&starter::clean(&answers)?)))
}

fn with_rules(app: &AppHandle, brief: String) -> String {
    let state = app.state::<AppState>();
    let lines = packs_store(&state).map(|store| packs::studio::load(&store).lines()).unwrap_or_default();
    if lines.is_empty() { brief } else { format!("{brief}\n\n{lines}") }
}

/// Creates a new or empty folder, writes the brief into it and starts the chosen agent there.
/// The agent gets only a fixed one-line instruction; every user-written word stays in the file.
#[tauri::command]
fn start_project(app: AppHandle, answers: starter::Answers, folder: String, agent: actions::StartAgent, model: Option<String>, effort: Option<String>) -> Result<String, String> {
    let options = actions::launch_options(agent, model.as_deref(), effort.as_deref())?;
    let brief = with_rules(&app, starter::brief(&starter::clean(&answers)?));
    let dir = starter::project_dir(&folder)?;
    let exe = actions::agent_available(agent)?;
    let created = starter::prepare(&dir, &brief)?;
    if let Err(e) = actions::start_agent_with(agent, &exe, &dir, &options, starter::LAUNCH_LINE) {
        starter::undo(&dir, created);
        return Err(e);
    }
    Ok(dir.to_string_lossy().into_owned())
}

fn project_folder(state: &AppState, project: &str) -> Result<Option<String>, String> {
    Ok(assistant::folder_of(state, project))
}

fn logged_folder(state: &AppState, project: &str) -> Result<Option<String>, String> {
    let cache = state.cache.lock().map_err(|e| e.to_string())?;
    Ok(cache
        .meta()
        .values()
        .filter(|m| !m.cwd.is_empty() && project != "unknown" && logs::project_name(&m.cwd) == project && std::path::Path::new(&m.cwd).is_dir())
        .max_by_key(|m| m.last_ts)
        .map(|m| m.cwd.clone()))
}

/// The folder "Map this repo" would use, shown to the user before they confirm.
#[tauri::command]
async fn map_target(app: AppHandle, project: String) -> Result<String, String> {
    blocking(app, move |state| {
        let folder = project_folder(state, &project)?.ok_or("This project's folder is unknown.")?;
        let dir = starter::existing_dir(&folder)?;
        starter::mappable(&dir)?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

/// Removes a leftover mapping brief from a project's folder (a run that never finished).
#[tauri::command]
async fn map_cancel(app: AppHandle, project: String) -> Result<bool, String> {
    blocking(app, move |state| {
        let folder = project_folder(state, &project)?.ok_or("This project's folder is unknown.")?;
        let dir = starter::existing_dir(&folder)?;
        Ok(starter::cancel(&dir))
    })
    .await
}

/// The mapping prompt, for "Copy prompt" on a project without a blueprint.
#[tauri::command]
fn map_prompt() -> String {
    starter::map_brief()
}

/// Starts the chosen agent in an existing project's folder with the mapping brief. The folder comes
/// from our own log cache; the UI sends only the project name.
#[tauri::command]
async fn map_project(app: AppHandle, project: String, agent: actions::StartAgent) -> Result<String, String> {
    blocking(app, move |state| {
        let folder = project_folder(state, &project)?.ok_or("This project's folder is unknown.")?;
        let dir = starter::existing_dir(&folder)?;
        starter::mappable(&dir)?;
        let exe = actions::agent_available(agent)?;
        let created = starter::prepare(&dir, &starter::map_brief())?;
        if let Err(e) = actions::start_agent(agent, &exe, &dir, starter::LAUNCH_LINE) {
            starter::undo(&dir, created);
            return Err(e);
        }
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

/// Continues a Claude session as a new branch (`--resume <id> --fork-session`) in a terminal.
#[tauri::command]
async fn fork_session(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |state| {
        let (m, _) = session_info(state, &id)?;
        actions::fork_in_terminal(&id, &m.cwd)
    })
    .await
}

/// Starts a new session of the chosen agent in the old session's folder, with the (edited) summary and the
/// next task as its first message. The summary travels in a file, never on a command line; the folder comes
/// from our own log index.
#[tauri::command]
async fn continue_session(app: AppHandle, id: String, agent: actions::StartAgent, summary: String, next: String) -> Result<String, String> {
    blocking(app, move |state| {
        let cwd = cwd_of(state, &id)?;
        let dir = starter::existing_dir(&cwd)?;
        starter::mappable(&dir)?;
        let brief = starter::handoff_brief(&summary, &next)?;
        let exe = actions::agent_available(agent)?;
        let created = starter::prepare_as(&dir, starter::HANDOFF_FILE, &brief)?;
        if let Err(e) = actions::start_agent(agent, &exe, &dir, starter::HANDOFF_LAUNCH_LINE) {
            starter::undo_file(&dir, starter::HANDOFF_FILE, created);
            return Err(e);
        }
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

/// A project's blueprint (diagram, stack, decision records), read from its folder. The UI sends
/// the project name; the folder comes from our own log cache. Dashboard only.
#[tauri::command]
async fn project_blueprint(app: AppHandle, project: String) -> Result<projectfiles::Blueprint, String> {
    blocking(app, move |state| {
        let folder = project_folder(state, &project)?;
        Ok(folder.map(|f| projectfiles::read_blueprint(std::path::Path::new(&f))).unwrap_or_default())
    })
    .await
}

/// One day (local, "YYYY-MM-DD") per project, read from the logs on demand. Dashboard only.
#[tauri::command]
async fn day_recap(app: AppHandle, date: String) -> Result<recap::Recap, String> {
    blocking(app, move |state| {
        let day: jiff::civil::Date = date.parse().map_err(|_| "Not a date.")?;
        let tz = ZonedDateTime::now().time_zone().clone();
        let start = |d: jiff::civil::Date| d.to_zoned_datetime(tz.clone()).map(|z| z.timestamp()).map_err(|e| e.to_string());
        let (from, to) = (start(day)?, start(day.tomorrow().map_err(|e| e.to_string())?)?);
        let marks = state.organize.lock().map_err(|e| e.to_string())?.clone();
        let mut sessions = {
            let mut cache = state.cache.lock().map_err(|e| e.to_string())?;
            refresh(state, &mut cache);
            let titles = titles_with_names(&cache, &marks);
            let mut sessions = recap::sessions(stats::dedupe(cache.requests()), from, to);
            for s in sessions.values_mut() {
                s.title = titles.get(s.id.as_str()).map_or("Untitled session", |t| t).to_string();
            }
            sessions
        };
        let all = session_files(state)?;
        for s in sessions.values_mut() {
            s.messages = all.get(&s.id).map(|f| transcript::read(f)).unwrap_or_default();
            let cwd = cwd_of(state, &s.id)?;
            let logs = edit_logs(state, &all, &s.id)?;
            s.files = transcript::changed_files(&logs, Some((from, to))).into_iter().map(|p| shorten(&cwd, p)).collect();
        }
        Ok(recap::build(sessions.into_values(), from, to))
    })
    .await
}

/// When each session's agent worked and waited for you since midnight, by session id.
#[tauri::command]
async fn day_activity(app: AppHandle) -> Result<HashMap<String, Vec<recap::Span>>, String> {
    blocking(app, |state| {
        let midnight = ZonedDateTime::now().start_of_day().map_err(|e| e.to_string())?.timestamp();
        let mut cache = state.cache.lock().map_err(|e| e.to_string())?;
        refresh(state, &mut cache);
        let mut days: HashMap<String, (Vec<i64>, Vec<i64>)> = HashMap::new();
        for r in cache.requests().filter(|r| r.ts >= midnight) {
            days.entry(r.session.clone()).or_default().1.push(r.ts.as_second());
        }
        for (id, at) in cache.prompts().filter(|(_, at)| *at >= midnight) {
            days.entry(id.to_string()).or_default().0.push(at.as_second());
        }
        Ok(days.into_iter().map(|(id, (prompts, requests))| (id, recap::spans(&prompts, &requests))).collect())
    })
    .await
}

/// Claude sessions active in the last two hours that edited the same file in that time.
/// Dashboard only: file paths stay out of the widget and notifications.
#[tauri::command]
async fn edit_collisions(app: AppHandle) -> Result<Vec<recap::Collision>, String> {
    blocking(app, |state| {
        let now = Timestamp::now();
        let from = now - SignedDuration::from_hours(2);
        let active: Vec<String> = build_dashboard(state)?
            .sessions
            .into_iter()
            .filter(|s| s.provider == Provider::Claude && s.state != "idle" && s.last_active.parse::<Timestamp>().is_ok_and(|t| t >= from))
            .map(|s| s.id)
            .collect();
        if active.len() < 2 {
            return Ok(vec![]);
        }
        let all = session_files(state)?;
        let mut edits = Vec::new();
        for id in active {
            let logs = edit_logs(state, &all, &id)?;
            edits.push((id, transcript::changed_files(&logs, Some((from, now + SignedDuration::from_mins(5))))));
        }
        let mut found = recap::collisions(&edits);
        for c in &mut found {
            let cwd = cwd_of(state, &c.sessions[0])?;
            c.files = c.files.drain(..).map(|p| shorten(&cwd, p)).collect();
        }
        Ok(found)
    })
    .await
}

/// The jump hotkey and tray item: bring up the session that is waiting for you, if any.
fn jump_to_waiting(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let Ok(d) = build_dashboard(&state) else { return };
        let unchecked: HashSet<String> = d.unchecked.iter().cloned().collect();
        if let Some(id) = stats::next_waiting(&d.sessions, &unchecked) {
            if focus(&state, id).is_err() || state.nav.lock().is_ok_and(|n| n.is_some()) {
                show_main(&app);
            }
        }
    });
}

/// Brings up where a session lives. Terminal sessions: their window, if the hook recorded it.
fn focus(state: &AppState, id: &str) -> Result<(), String> {
    let m = state.cache.lock().map_err(|e| e.to_string())?.meta().get(id).map(|m| (*m).clone()).ok_or("Unknown session.")?;
    mark_checked(state, id);
    if m.entrypoint == copilot::VISUAL_STUDIO {
        return actions::focus_visual_studio(&m.cwd);
    }
    if m.entrypoint == "sdk-cli" {
        // A chat Jharoka started itself lives in Jharoka: open it here, not in VS Code.
        show_in_app(state, id, &m.cwd);
        return Ok(());
    }
    let terminal = state.live.lock().map_err(|e| e.to_string())?.get(id).and_then(|l| l.terminal);
    if let Some((window, pid)) = terminal.filter(|_| m.entrypoint == "cli") {
        if actions::focus_terminal(window, pid).is_ok() {
            return Ok(());
        }
    }
    // Claude Code sessions that live in VS Code open their chat; the rest open their project.
    let in_extension = m.provider == Provider::Claude && m.entrypoint.contains("vscode");
    actions::open_in_vscode(id, &m.cwd, in_extension)
}

#[tauri::command]
async fn show_session(app: AppHandle, id: String) -> Result<(), String> {
    let handle = app.clone();
    blocking(app, move |s| {
        let m = s.cache.lock().map_err(|e| e.to_string())?.meta().get(id.as_str()).map(|m| (*m).clone()).ok_or("Unknown session.")?;
        mark_checked(s, &id);
        show_in_app(s, &id, &m.cwd);
        show_main(&handle);
        Ok(())
    })
    .await
}

fn show_in_app(state: &AppState, id: &str, cwd: &str) {
    let task = state.tasks.list().into_iter().find(|t| t.session_id.as_deref() == Some(id)).map(|t| t.id).unwrap_or_default();
    assistant::request_nav(state, assistant::Nav { page: "work".into(), project: logs::project_name(cwd), task, session: id.to_string(), ..Default::default() });
}

/// A desktop notification that opens its session when clicked (the dashboard if it can't).
#[cfg(windows)]
fn toast(app: &AppHandle, alert: &events::Alert) {
    use tauri_winrt_notification::Toast;
    // Dev builds aren't registered with Windows, so they borrow PowerShell's id (as the plugin does).
    let id = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
    let (handle, session) = (app.clone(), alert.session.clone());
    let shown = Toast::new(&id)
        .title(&alert.title)
        .text1(&alert.body)
        .sound(None) // we play our own chime
        .on_activated(move |_| {
            let (app, session) = (handle.clone(), session.clone());
            std::thread::spawn(move || {
                let state = app.state::<AppState>();
                if session.is_empty() || focus(&state, &session).is_err() || state.nav.lock().is_ok_and(|n| n.is_some()) {
                    show_main(&app);
                }
            });
            Ok(())
        })
        .show();
    if let Err(e) = shown {
        eprintln!("[agentpulse] notification failed: {e}");
    }
}

#[cfg(not(windows))]
fn toast(app: &AppHandle, alert: &events::Alert) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(&alert.title).body(&alert.body).show();
}

/// Sessions with a log in the history window, with the agents' own titles.
fn logged_sessions(state: &AppState) -> Result<Vec<stats::SessionRow>, String> {
    let mut cache = state.cache.lock().map_err(|e| e.to_string())?;
    refresh(state, &mut cache);
    Ok(stats::history(cache.requests(), &cache.titles(), &cache.meta(), &ZonedDateTime::now()))
}

/// Sessions with a log in the history window, plus saved copies of older ones, newest first.
fn all_sessions(state: &AppState) -> Result<Vec<stats::SessionRow>, String> {
    let marks = state.organize.lock().map_err(|e| e.to_string())?.clone();
    let mut rows = logged_sessions(state)?;
    let live: HashSet<String> = rows.iter().map(|r| r.id.clone()).collect();
    for id in library::saved_ids(&state.saved_dir).into_iter().filter(|id| !live.contains(id)) {
        if let Some(row) = library::load_saved_row(&state.saved_dir, &id) {
            rows.push(stats::SessionRow { saved: true, ..row });
        }
    }
    for r in &mut rows {
        r.marks = marks.get(&r.id).cloned().unwrap_or_default();
        if !r.marks.name.is_empty() {
            r.title = r.marks.name.clone();
        }
    }
    rows.sort_by(|a, b| b.last_active.cmp(&a.last_active));
    Ok(rows)
}

/// Every session, for the session browser and projects (fetched on demand, not polled).
#[tauri::command]
async fn session_history(app: AppHandle) -> Result<Vec<stats::SessionRow>, String> {
    blocking(app, all_sessions).await
}

/// A session's messages from its logs, or from the saved copy once the logs are gone.
/// The id only selects among files AgentPulse already knows; it is never a path.
fn messages_of(state: &AppState, files: Option<&Vec<(PathBuf, Provider)>>, id: &str) -> Vec<transcript::Message> {
    match files {
        Some(f) => transcript::read(f),
        None => library::load_saved(&state.saved_dir, id).map(|c| c.messages).unwrap_or_default(),
    }
}

/// Log files per session. The cache lock is released before any file is read.
fn session_files(state: &AppState) -> Result<HashMap<String, Vec<(PathBuf, Provider)>>, String> {
    Ok(state.cache.lock().map_err(|e| e.to_string())?.session_files())
}

#[derive(serde::Serialize)]
struct Transcript {
    messages: Vec<transcript::Message>,
    /// Older messages left out to keep the page responsive.
    hidden: usize,
}

const MAX_SHOWN_MESSAGES: usize = 400;

#[tauri::command]
async fn read_session(app: AppHandle, id: String) -> Result<Transcript, String> {
    blocking(app, move |state| {
        let mut messages = messages_of(state, session_files(state)?.get(&id), &id);
        let hidden = messages.len().saturating_sub(MAX_SHOWN_MESSAGES);
        messages.drain(..hidden);
        Ok(Transcript { messages, hidden })
    })
    .await
}

#[derive(serde::Serialize)]
struct Thread {
    messages: Vec<transcript::Entry>,
    hidden: usize,
}

/// The conversation with the agent's tool calls as one-line steps, for the project page's thread.
#[tauri::command]
async fn read_session_thread(app: AppHandle, id: String) -> Result<Thread, String> {
    blocking(app, move |state| {
        let mut messages = match session_files(state)?.get(&id) {
            Some(files) => transcript::read_thread(files),
            None => messages_of(state, None, &id).into_iter().map(|m| transcript::Entry { role: m.role, text: m.text, at: m.at, steps: Vec::new(), images: 0 }).collect(),
        };
        let hidden = messages.len().saturating_sub(MAX_SHOWN_MESSAGES);
        messages.drain(..hidden);
        Ok(Thread { messages, hidden })
    })
    .await
}

/// The pictures of one message, for the conversation view. The UI names a session and a time, never a path.
#[tauri::command]
async fn session_images(app: AppHandle, id: String, at: String) -> Result<Vec<String>, String> {
    blocking(app, move |state| Ok(session_files(state)?.get(&id).filter(|_| !at.is_empty()).map(|files| transcript::pictures(files, &at)).unwrap_or_default())).await
}

/// The chat's project and folder. The path must really appear in that chat's messages.
fn chat_root(state: &AppState, id: &str, path: &str) -> Result<(String, PathBuf), String> {
    let messages = messages_of(state, session_files(state)?.get(id), id);
    let in_message = messages.iter().any(|m| m.text.contains(path));
    let in_step = || {
        let live = state.tasks.list().into_iter().filter(|t| t.session_id.as_deref() == Some(id) || t.resumed.as_deref() == Some(id)).any(|t| t.items.iter().any(|i| i.kind == "tool" && i.text.contains(path)));
        live || session_files(state).ok().and_then(|f| f.get(id).map(|f| transcript::read_thread(f))).is_some_and(|thread| thread.iter().any(|e| e.steps.iter().any(|s| s.text.contains(path))))
    };
    if path.is_empty() || !(in_message || in_step()) {
        return Err("That path isn't in this chat.".into());
    }
    let cwd = state.cache.lock().map_err(|e| e.to_string())?.meta().get(id).map(|m| m.cwd.clone()).filter(|c| !c.is_empty()).ok_or("This chat's folder is unknown.")?;
    let project = logs::project_name(&cwd);
    let root = assistant::project_root(state, &project)?;
    Ok((project, root))
}

#[tauri::command]
async fn chat_path(app: AppHandle, id: String, path: String) -> Result<browse::ChatPath, String> {
    blocking(app, move |state| {
        let (project, root) = chat_root(state, &id, &path)?;
        let mut target = browse::chat_path(&root, &path)?;
        if target.file.is_some() {
            target.project = Some(project);
        }
        Ok(target)
    })
    .await
}

#[tauri::command]
async fn chat_media(app: AppHandle, id: String, path: String) -> Result<tauri::ipc::Response, String> {
    blocking(app, move |state| {
        let (_, root) = chat_root(state, &id, &path)?;
        browse::media(&browse::chat_file(&root, &path)?).map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn project_media(app: AppHandle, project: String, path: String) -> Result<tauri::ipc::Response, String> {
    blocking(app, move |state| browse::media(&browse::resolve(&assistant::project_root(state, &project)?, &path)?).map(tauri::ipc::Response::new)).await
}

#[tauri::command]
async fn read_agent_thread(app: AppHandle, session: String, agent: String) -> Result<Thread, String> {
    blocking(app, move |state| {
        let (path, provider) = state.cache.lock().map_err(|e| e.to_string())?.subagent_file(&session, &agent).ok_or("That agent's log was not found")?;
        let mut messages = transcript::read_agent_thread(&path, provider, &agent);
        let hidden = messages.len().saturating_sub(MAX_SHOWN_MESSAGES);
        messages.drain(..hidden);
        Ok(Thread { messages, hidden })
    })
    .await
}

const MAX_PEEK_CHARS: usize = 1500;

/// The agent's last message in a session, for the widget's "last output" peek (maintainer decision,
/// 2026-12-09). Only when the user asks for it, only the tail, plain text; never polled or pushed.
#[tauri::command]
async fn last_reply(app: AppHandle, id: String) -> Result<String, String> {
    blocking(app, move |state| {
        let messages = messages_of(state, session_files(state)?.get(&id), &id);
        let text = messages.iter().rev().find(|m| m.role == "agent").map(|m| m.text.trim()).unwrap_or_default();
        let skip = text.chars().count().saturating_sub(MAX_PEEK_CHARS);
        Ok(if skip > 0 { format!("…{}", text.chars().skip(skip).collect::<String>()) } else { text.to_string() })
    })
    .await
}

#[derive(serde::Serialize)]
struct Hit {
    id: String,
    snippet: String,
}

/// Searches what was said, not just titles. Reads the logs on demand; nothing is indexed.
/// shortcut: every search rereads every log; build an index if it gets slow.
#[tauri::command]
async fn search_conversations(app: AppHandle, query: String) -> Result<Vec<Hit>, String> {
    blocking(app, move |state| {
        let words = transcript::words(&query);
        let files = session_files(state)?;
        let ids: HashSet<String> = files.keys().cloned().chain(library::saved_ids(&state.saved_dir)).collect();
        Ok(ids
            .into_iter()
            .filter_map(|id| transcript::snippet(&messages_of(state, files.get(&id), &id), &words).map(|snippet| Hit { id, snippet }))
            .collect())
    })
    .await
}

/// Markdown brief of a session, for the user to review and paste into another agent.
#[tauri::command]
async fn handoff(app: AppHandle, id: String) -> Result<String, String> {
    blocking(app, move |state| {
        let row = all_sessions(state)?.into_iter().find(|r| r.id == id).ok_or("Unknown session.")?;
        let messages = messages_of(state, session_files(state)?.get(&id), &id);
        if messages.is_empty() {
            return Err("No conversation text found for this session.".into());
        }
        Ok(transcript::handoff(&row.title, &row.project, row.provider.label(), &row.marks.note, &messages))
    })
    .await
}

#[derive(serde::Serialize)]
struct AiHandoff {
    text: String,
    tokens: u64,
}

/// The same brief written by the chosen agent. Without `write` nothing is sent: it only says about what it would cost.
#[tauri::command]
async fn handoff_ai(app: AppHandle, id: String, write: bool, agent: String, model: String, effort: String) -> Result<AiHandoff, String> {
    blocking(app, move |state| {
        let row = all_sessions(state)?.into_iter().find(|r| r.id == id).ok_or("Unknown session.")?;
        let messages = messages_of(state, session_files(state)?.get(&id), &id);
        if messages.is_empty() {
            return Err("No conversation text found for this session.".into());
        }
        let input = transcript::handoff_input(&messages);
        if !write {
            let tokens = packs::estimated_tokens(&input) + packs::estimated_tokens(transcript::HANDOFF_SYSTEM) + HANDOFF_REPLY_TOKENS;
            return Ok(AiHandoff { text: String::new(), tokens: tokens as u64 });
        }
        let wait = std::time::Duration::from_secs(120);
        let (reply, tokens) = match agent.as_str() {
            "claude" => actions::claude_counted(if actions::valid_assistant_model(&model) { &model } else { "sonnet" }, &effort, transcript::HANDOFF_SYSTEM, &input, wait)?,
            "codex" | "copilot" => (actions::agent_ask(&agent, &model, &effort, &format!("{}\n\n{input}", transcript::HANDOFF_SYSTEM), wait)?, 0),
            _ => return Err("Unknown assistant.".into()),
        };
        let text = format!("# Handoff: {}\n\nProject: {}\nPrevious agent: {}\n\n{}\n\nCheck the current state of the files before continuing.\n", row.title, row.project, row.provider.label(), reply.trim());
        Ok(AiHandoff { text, tokens })
    })
    .await
}

const HANDOFF_REPLY_TOKENS: usize = 800;

/// The user's name, note, tags, pin and archive flag for a session.
#[tauri::command]
async fn set_marks(app: AppHandle, id: String, marks: library::Marks) -> Result<library::Marks, String> {
    blocking(app, move |state| {
        let mut all = state.organize.lock().map_err(|e| e.to_string())?;
        library::set(&mut all, &state.organize_path, &id, marks)
    })
    .await
}

/// Deletes the saved conversation copies. Only with "Keep history" off, or they'd come right back.
#[tauri::command]
async fn delete_saved_copies(app: AppHandle) -> Result<usize, String> {
    blocking(app, |state| {
        if keeping_history(state) {
            return Err("Turn off Keep history first.".into());
        }
        library::delete_saved(&state.saved_dir)
    })
    .await
}

fn keeping_history(state: &AppState) -> bool {
    state.settings.lock().is_ok_and(|s| s.history.keep)
}

/// While "Keep history" is on, copies every session that changed since its last copy.
fn spawn_keeper(app: AppHandle) {
    std::thread::spawn(move || {
        let mut copied: HashMap<String, String> = HashMap::new();
        loop {
            std::thread::sleep(Duration::from_secs(30));
            let state = app.state::<AppState>();
            if !keeping_history(&state) {
                copied.clear();
                continue;
            }
            let (Ok(rows), Ok(files)) = (logged_sessions(&state), session_files(&state)) else { continue };
            for row in rows {
                if copied.get(&row.id) == Some(&row.last_active) {
                    continue;
                }
                let Some(f) = files.get(&row.id) else { continue };
                let (id, last_active) = (row.id.clone(), row.last_active.clone());
                let copy = library::Saved { messages: transcript::read(f), row };
                // Checked right before writing, so turning it off stops the copying at once.
                if !keeping_history(&state) {
                    break;
                }
                match library::save_copy(&state.saved_dir, &copy) {
                    Ok(()) => {
                        copied.insert(id, last_active);
                    }
                    Err(e) => eprintln!("[agentpulse] couldn't keep a copy: {e}"),
                }
            }
        }
    });
}

fn refresh(state: &AppState, cache: &mut logs::LogCache) {
    // One spare day so files touched just before the window's first midnight are included.
    let since = SystemTime::now() - Duration::from_secs((stats::HISTORY_DAYS as u64 + 1) * 86_400);
    let started = std::time::Instant::now();
    cache.refresh(&state.roots, since);
    if cfg!(debug_assertions) && started.elapsed().as_millis() > 200 {
        eprintln!("[agentpulse] log refresh took {:?}", started.elapsed());
    }
}

#[derive(serde::Serialize)]
struct HookInfo {
    #[serde(flatten)]
    status: hooks::HookStatus,
    settings_path: String,
    /// Set after connect/disconnect when an existing settings.json was backed up.
    backup_path: Option<String>,
    heard: bool,
    trusted: bool,
}

fn hook_info(state: &AppState, backup: Option<PathBuf>) -> Result<HookInfo, String> {
    let path = state.claude_dir.join("settings.json");
    Ok(HookInfo {
        status: hooks::status(&hooks::read_settings(&path)?),
        settings_path: path.to_string_lossy().into_owned(),
        backup_path: backup.map(|b| b.to_string_lossy().into_owned()),
        heard: false,
        trusted: false,
    })
}

fn codex_hook_info(state: &AppState, backup: Option<PathBuf>) -> Result<HookInfo, String> {
    let path = state.codex_dir.join("hooks.json");
    let events = state.script_path.parent().and_then(|d| d.parent()).map(|d| d.join("events.jsonl"));
    Ok(HookInfo {
        status: hooks::codex_status(&hooks::read_settings(&path)?),
        settings_path: path.to_string_lossy().into_owned(),
        backup_path: backup.map(|b| b.to_string_lossy().into_owned()),
        trusted: std::fs::read_to_string(state.codex_dir.join("config.toml")).is_ok_and(|t| hooks::codex_trusted(&t)),
        heard: events.and_then(|p| std::fs::read_to_string(p).ok()).is_some_and(|t| t.contains(r#""agent":"codex""#)),
    })
}

/// Which AgentPulse hooks are registered in Claude Code's settings.json, or with
/// `agent: "codex"` in Codex's hooks.json (read-only). The same for connect and disconnect.
#[tauri::command]
async fn hook_status(app: AppHandle, agent: Option<String>) -> Result<HookInfo, String> {
    blocking(app, move |s| if agent.as_deref() == Some("codex") { codex_hook_info(s, None) } else { hook_info(s, None) }).await
}

/// Installs the hook script into AgentPulse's data folder, registers it for all six events and
/// wraps the Claude Code status line (for plan limits) in settings.json (backed up first).
/// Only our own entries are touched; the user's own status line is saved and still runs.
#[tauri::command]
async fn connect_hooks(app: AppHandle, agent: Option<String>) -> Result<HookInfo, String> {
    blocking(app, move |s| {
        install_script(&s.script_path)?;
        if agent.as_deref() == Some("codex") {
            let path = s.codex_dir.join("hooks.json");
            let updated = hooks::connect_codex(hooks::read_settings(&path)?, &hooks::command_for(&s.script_path))?;
            std::fs::create_dir_all(&s.codex_dir).map_err(|e| e.to_string())?;
            let backup = hooks::write_settings(&path, &updated)?;
            return codex_hook_info(s, backup);
        }
        let path = s.claude_dir.join("settings.json");
        let updated = hooks::connect(hooks::read_settings(&path)?, &hooks::command_for(&s.script_path))?;
        let (updated, saved) = hooks::wrap_status_line(updated, &hooks::command_for(&statusline_path(&s.script_path)));
        if let hooks::SavedStatusLine::Save(original) = saved {
            // Saved before settings.json points at the wrapper, so the user's line never goes missing.
            let text = serde_json::to_string_pretty(&original.unwrap_or(serde_json::Value::Null)).map_err(|e| e.to_string())?;
            write_atomic(&original_status_line_path(&s.script_path), &text)?;
        }
        std::fs::create_dir_all(&s.claude_dir).map_err(|e| e.to_string())?;
        let backup = hooks::write_settings(&path, &updated)?;
        hook_info(s, backup)
    })
    .await
}

#[tauri::command]
async fn disconnect_hooks(app: AppHandle, agent: Option<String>) -> Result<HookInfo, String> {
    blocking(app, move |s| {
        if agent.as_deref() == Some("codex") {
            let path = s.codex_dir.join("hooks.json");
            let updated = hooks::disconnect(hooks::read_settings(&path)?)?;
            let backup = hooks::write_settings(&path, &updated)?;
            return codex_hook_info(s, backup);
        }
        let path = s.claude_dir.join("settings.json");
        let saved_path = original_status_line_path(&s.script_path);
        let original = std::fs::read_to_string(&saved_path).ok().and_then(|t| serde_json::from_str(&t).ok());
        let updated = hooks::restore_status_line(hooks::disconnect(hooks::read_settings(&path)?)?, original);
        let backup = hooks::write_settings(&path, &updated)?;
        let _ = std::fs::remove_file(&saved_path);
        hook_info(s, backup)
    })
    .await
}

fn statusline_path(script: &std::path::Path) -> PathBuf {
    script.with_file_name("statusline.ps1")
}

/// The user's own `statusLine` object (or `null`), run by the wrapper and restored on disconnect.
fn original_status_line_path(script: &std::path::Path) -> PathBuf {
    script.with_file_name("statusline-original.json")
}

fn write_atomic(path: &std::path::Path, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Installs (or refreshes) both scripts next to each other.
fn install_script(path: &std::path::Path) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, hooks::SCRIPT).map_err(|e| format!("Couldn't install the hook script: {e}"))?;
    std::fs::write(statusline_path(path), hooks::STATUSLINE_SCRIPT).map_err(|e| format!("Couldn't install the status-line script: {e}"))
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    // A dev build loads its UI from the Vite dev server, which isn't running at sign-in, so it
    // would start as a blank window. Only an installed (release) build may register itself.
    if enabled && cfg!(debug_assertions) {
        return Err("Start with Windows works in the installed app only. Dev builds need `npm run tauri dev` running.".into());
    }
    let a = app.autolaunch();
    if enabled { a.enable() } else { a.disable() }.map_err(|e| e.to_string())?;
    a.is_enabled().map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct UpdateInfo {
    current: String,
    /// Newer version on GitHub Releases, if any.
    available: Option<String>,
    notes: Option<String>,
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Asks GitHub Releases for a newer version.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| format!("Couldn't check for updates: {e}"))?;
    Ok(UpdateInfo {
        current: app.package_info().version.to_string(),
        available: update.as_ref().map(|u| u.version.clone()),
        notes: update.and_then(|u| u.body),
    })
}

/// Downloads the update, verifies its signature against our public key, installs, restarts.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let Some(update) = update else { return Err("Already up to date.".into()) };
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("Update failed: {e}"))?;
    app.restart();
}

/// Passed by the login item so AgentPulse starts in the tray without opening a window.
const MINIMIZED_FLAG: &str = "--minimized";

/// Shows/hides the floating widget from anywhere while AgentPulse runs (tray included).
/// Four keys on purpose: shorter combos are taken by editors (Ctrl+Alt+P is "attach" in Visual Studio).
const WIDGET_HOTKEY: &str = "Ctrl+Shift+Alt+P";
const JUMP_HOTKEY: &str = "Ctrl+Shift+Alt+J";

#[tauri::command]
fn toggle_widget(app: AppHandle) {
    if let Some(w) = app.get_webview_window("widget") {
        let show = !w.is_visible().unwrap_or(false);
        let _ = if show { w.show() } else { w.hide() };
        remember_widget(&app, show);
    }
}

fn remember_widget(app: &AppHandle, visible: bool) {
    let flag = &app.state::<AppState>().widget_flag;
    let _ = if visible { std::fs::write(flag, "") } else { std::fs::remove_file(flag) };
}

/// The widget's "open dashboard" button.
#[tauri::command]
fn open_dashboard(app: AppHandle) {
    show_main(&app);
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

const STATUS_AT: (f32, f32) = (25.5, 25.5);

const BRACE: [(f32, f32); 11] = [(10.0, 6.0), (8.0, 6.0), (6.6, 6.6), (6.0, 8.0), (6.0, 14.0), (5.4, 15.4), (4.0, 16.0), (5.4, 16.6), (6.0, 18.0), (6.0, 24.0), (6.6, 25.4)];
const BRACE_FOOT: [(f32, f32); 3] = [(6.6, 25.4), (8.0, 26.0), (10.0, 26.0)];
const PROMPT: [(f32, f32); 3] = [(13.5, 11.0), (18.5, 16.0), (13.5, 21.0)];

fn stroke_cover(x: f32, y: f32, line: &[(f32, f32)], half: f32) -> f32 {
    line.windows(2)
        .map(|s| {
            let ((ax, ay), (bx, by)) = (s[0], s[1]);
            let (dx, dy) = (bx - ax, by - ay);
            let t = (((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
            (half + 0.5 - (x - ax - t * dx).hypot(y - ay - t * dy)).clamp(0.0, 1.0)
        })
        .fold(0.0, f32::max)
}

/// The app's own mark (white braces around a warm prompt on a near-black tile), so the tray matches
/// the taskbar and the window. The status is only a small dot in the lower corner, never the logo's colour.
fn tray_icon(light: [u8; 3], badge: bool) -> Image<'static> {
    const N: usize = 32;
    const BG: [f32; 3] = [23.0, 24.0, 27.0];
    const LINE: [f32; 3] = [255.0, 255.0, 255.0];
    const WARM: [f32; 3] = [255.0, 122.0, 77.0];
    const DOT: [f32; 3] = [52.0, 211.0, 153.0];
    const DOT_AT: (f32, f32) = (25.5, 6.5);
    let status = light != QUIET;
    let mut px = Vec::with_capacity(N * N * 4);
    for y in 0..N {
        for x in 0..N {
            let (cx, cy) = (x as f32 + 0.5, y as f32 + 0.5);
            let (qx, qy) = (((cx - 16.0).abs() - 9.0).max(0.0), ((cy - 16.0).abs() - 9.0).max(0.0));
            let tile = (7.5 - qx.hypot(qy)).clamp(0.0, 1.0);
            let mx = cx.min(N as f32 - cx);
            let ink = stroke_cover(mx, cy, &BRACE, 2.0).max(stroke_cover(mx, cy, &BRACE_FOOT, 2.0));
            let prompt = stroke_cover(cx, cy, &PROMPT, 1.5);
            let d = (cx - DOT_AT.0).hypot(cy - DOT_AT.1);
            let (dot, gap) = if badge { ((5.5 - d).clamp(0.0, 1.0), (7.5 - d).clamp(0.0, 1.0)) } else { (0.0, 0.0) };
            let ds = (cx - STATUS_AT.0).hypot(cy - STATUS_AT.1);
            let (lamp, cut) = if status { ((4.6 - ds).clamp(0.0, 1.0), (6.4 - ds).clamp(0.0, 1.0)) } else { (0.0, 0.0) };
            let c = |i: usize| {
                let mut v = BG[i] * (1.0 - ink) + LINE[i] * ink;
                v = v * (1.0 - prompt) + WARM[i] * prompt;
                v = v * (1.0 - lamp) + light[i] as f32 * lamp;
                (v * (1.0 - dot) + DOT[i] * dot) as u8
            };
            let alpha = (tile * (1.0 - gap.max(cut * (1.0 - lamp)))).max(dot).max(lamp);
            px.extend_from_slice(&[c(0), c(1), c(2), (alpha * 255.0) as u8]);
        }
    }
    Image::new_owned(px, N as u32, N as u32)
}

const QUIET: [u8; 3] = [0x8b, 0x93, 0xa7];
const WORKING: [u8; 3] = [0x38, 0xbd, 0xf8];
const NEEDS_YOU: [u8; 3] = [0xfb, 0xbf, 0x24];

/// What the tray shows: line color, tooltip, and how many finished sessions aren't checked yet.
type TrayLook = ([u8; 3], String, usize);

/// 3×5 pixel glyphs (rows top to bottom, 3 bits each) for the taskbar badge count.
fn glyph(c: char) -> u16 {
    match c {
        '1' => 0b010_110_010_010_111,
        '2' => 0b111_001_111_100_111,
        '3' => 0b111_001_111_001_111,
        '4' => 0b101_101_111_001_001,
        '5' => 0b111_100_111_001_111,
        '6' => 0b111_100_111_101_111,
        '7' => 0b111_001_001_001_001,
        '8' => 0b111_101_111_101_111,
        '9' => 0b111_101_111_001_111,
        _ => 0b000_010_111_010_000, // '+'
    }
}

/// 32×32 taskbar overlay: a green circle with the unchecked count in white ("9+" past nine),
/// shown in the corner of AgentPulse's taskbar button like a chat app's badge.
fn badge_icon(count: usize) -> Image<'static> {
    const N: usize = 32;
    const GREEN: [u8; 3] = [0x05, 0x96, 0x69]; // darker than the tray dot, so white digits stay readable
    let text: Vec<char> = if count > 9 { vec!['9', '+'] } else { count.to_string().chars().collect() };
    let scale = if text.len() == 1 { 4 } else { 3 };
    let width = text.len() * 3 * scale + (text.len() - 1) * scale;
    let (x0, y0) = ((N - width) / 2, (N - 5 * scale) / 2);
    let lit = |x: usize, y: usize| -> bool {
        let (Some(dx), Some(dy)) = (x.checked_sub(x0), y.checked_sub(y0)) else { return false };
        let (gx, gy) = (dx / scale, dy / scale);
        let (i, col) = (gx / 4, gx % 4); // 3 columns + 1 gap per glyph
        match text.get(i) {
            Some(&c) if col < 3 && gy < 5 => (glyph(c) >> ((4 - gy) * 3 + (2 - col))) & 1 == 1,
            _ => false,
        }
    };
    let mut px = Vec::with_capacity(N * N * 4);
    for y in 0..N {
        for x in 0..N {
            let d = (x as f32 + 0.5 - 16.0).hypot(y as f32 + 0.5 - 16.0);
            let a = ((16.0 - d).clamp(0.0, 1.0) * 255.0) as u8;
            let rgb = if lit(x, y) { [255, 255, 255] } else { GREEN };
            px.extend_from_slice(&[rgb[0], rgb[1], rgb[2], a]);
        }
    }
    Image::new_owned(px, N as u32, N as u32)
}

/// Tray look from hook states, log-only agents, running sub-agents and unchecked finished sessions.
fn tray_status(live: &HashMap<String, events::Live>, logs: &HashMap<String, stats::LogState>, agent_sessions: &[String], unchecked: usize) -> TrayLook {
    let recent = Timestamp::now() - SignedDuration::from_hours(8);
    let hooked = |s| live.values().filter(|l| l.state == s && l.since > recent).count();
    let needs = hooked(State::NeedsYou);
    let working = hooked(State::Working) + logs.iter().filter(|(id, s)| s.state == "working" && !live.contains_key(*id)).count();
    // Sub-agents of a session that has ended were stopped with it.
    let agents = agent_sessions.iter().filter(|id| live.get(*id).is_none_or(|l| l.state != State::Ended)).count();
    let mut parts = Vec::new();
    if needs > 0 {
        parts.push(format!("{needs} need{} you", if needs == 1 { "s" } else { "" }));
    }
    if unchecked > 0 {
        parts.push(format!("{unchecked} finished, not checked yet"));
    }
    if working > 0 {
        parts.push(format!("{working} working"));
    }
    if agents > 0 {
        parts.push(format!("{agents} sub-agent{} running", if agents == 1 { "" } else { "s" }));
    }
    let tip = if parts.is_empty() { "Jharoka: all quiet".to_string() } else { format!("Jharoka: {}", parts.join(", ")) };
    let color = if needs > 0 { NEEDS_YOU } else if working + agents > 0 { WORKING } else { QUIET };
    (color, tip, unchecked)
}

/// Chats started in the app run with the hooks off, so their end is noticed here: ids that were
/// busy at the last look and no longer are.
fn newly_finished<'a>(busy: &mut HashSet<String>, tasks: impl Iterator<Item = (&'a str, workspace::Status)>) -> Vec<(&'a str, workspace::Status)> {
    let mut next = HashSet::new();
    let mut ended = Vec::new();
    for (id, status) in tasks {
        if matches!(status, workspace::Status::Working | workspace::Status::Waiting) {
            next.insert(id.to_string());
        } else if busy.contains(id) && matches!(status, workspace::Status::Idle | workspace::Status::Error) {
            ended.push((id, status));
        }
    }
    *busy = next;
    ended
}

/// Every 2 s: refresh all agent logs (agents without hooks only show up there), alert when a
/// log-only session finishes its turn, and keep the tray light and badge current. The first pass
/// also parses the whole history, so the first dashboard call is fast.
fn spawn_monitor(app: AppHandle) {
    std::thread::spawn(move || {
        let mut before: Option<HashMap<String, stats::LogState>> = None;
        // Plus whether the dashboard was visible: Windows drops a taskbar overlay when the window
        // hides, so it's set again when the window comes back.
        let mut shown: Option<(TrayLook, bool)> = None;
        let mut busy: HashSet<String> = HashSet::new();
        loop {
            let state = app.state::<AppState>();
            let tasks = state.tasks.list();
            let held = |t: &workspace::Task| if t.agents_running && t.status == workspace::Status::Idle { workspace::Status::Working } else { t.status };
            for (id, status) in newly_finished(&mut busy, tasks.iter().map(|t| (t.id.as_str(), held(t)))) {
                let Some(t) = tasks.iter().find(|t| t.id == id) else { continue };
                if t.items.last().is_some_and(|i| i.text.starts_with("Interrupted.")) {
                    continue;
                }
                let failed = status == workspace::Status::Error;
                let what = if failed { "stopped with an error" } else { "finished" };
                let body = if failed { t.error.clone() } else { "Task complete.".into() };
                on_alert(&app, &events::Alert { kind: AlertKind::Done, project: t.project.clone(), title: format!("{}: {what}", t.project), body, session: t.session_id.clone().unwrap_or_default(), took_secs: None });
            }
            let snapshot = state.cache.lock().ok().map(|mut cache| {
                refresh(&state, &mut cache);
                let now = Timestamp::now();
                let agents: Vec<String> = cache.agents().into_iter().filter(|a| stats::agent_running(a, now)).map(|a| a.session.clone()).collect();
                (stats::log_states(&cache.meta(), now), agents)
            });
            if let Some((logs, agents)) = snapshot {
                if let Some(b) = &before {
                    let mut hooked = state.live.lock().map(|l| l.keys().cloned().collect::<HashSet<_>>()).unwrap_or_default();
                    hooked.extend(state.tasks.list().into_iter().filter_map(|t| t.session_id));
                    for (kind, id, s) in stats::log_alerts(b, &logs).into_iter().filter(|a| !hooked.contains(a.1)) {
                        let (what, body) = match kind {
                            AlertKind::Done => ("finished", "Task complete."),
                            _ => ("needs you", "Waiting for your answer or approval."),
                        };
                        let title = format!("{} {what}: {}", s.provider.label(), s.project);
                        on_alert(&app, &events::Alert { kind, project: s.project.clone(), title, body: body.into(), session: id.to_string(), took_secs: None });
                    }
                }
                let live = state.live.lock().map(|l| l.clone()).unwrap_or_default();
                let unchecked = state
                    .unchecked
                    .lock()
                    .map(|mut u| {
                        u.retain(|id| stats::still_unchecked(live.get(id).map(|l| l.state), logs.get(id).map(|s| s.state)));
                        u.len()
                    })
                    .unwrap_or(0);
                let mut look = tray_status(&live, &logs, &agents, unchecked);
                if app.state::<AppState>().voice.listening_for().is_some() {
                    look.1 = format!("Microphone is on. {}", look.1);
                }
                let main = app.get_webview_window("main");
                let visible = main.as_ref().is_some_and(|w| w.is_visible().unwrap_or(false));
                let now_shown = (look, visible);
                if shown.as_ref() != Some(&now_shown) {
                    let count = now_shown.0 .2;
                    if let Some(tray) = app.tray_by_id("main") {
                        let _ = tray.set_icon(Some(tray_icon(now_shown.0 .0, count > 0)));
                        let _ = tray.set_tooltip(Some(&now_shown.0 .1));
                    }
                    #[cfg(windows)]
                    if let Some(w) = main {
                        let _ = w.set_overlay_icon((count > 0).then(|| badge_icon(count)));
                    }
                    shown = Some(now_shown);
                }
                before = Some(logs);
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri_plugin_window_state::StateFlags;
    let mut builder = tauri::Builder::default();
    // Must be first: a second launch just focuses the running instance. A debug build with its own
    // data folder (demo data, fresh-user tests) may run next to the installed app.
    if !(cfg!(debug_assertions) && std::env::var_os("AGENTPULSE_DATA_DIR").is_some()) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));
    }
    builder
        .register_uri_scheme_protocol("preview", |ctx, request| preview::serve(ctx.app_handle(), ctx.webview_label(), request.uri().path()))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![MINIMIZED_FLAG]),
        ))
        // Windows reopen where the user left them; visibility is ours (tray start, widget flag).
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED).build())
        .invoke_handler(tauri::generate_handler![
            dashboard,
            hook_status,
            timeline::timeline,
            timeline::timeline_patch,
            timeline::timeline_since,
            timeline::timeline_restore,
            connect_hooks,
            disconnect_hooks,
            get_autostart,
            set_autostart,
            app_version,
            check_update,
            install_update,
            get_settings,
            save_settings,
            calibrate_claude,
            github_stats,
            github_pull_preview,
            github_connect,
            github_progress,
            background_tasks,
            open_github,
            stop_session,
            mark_session_idle,
            github_accounts,
            project_groups,
            group_rename,
            group_move,
            test_push,
            test_sound,
            set_sound,
            mark_all_checked,
            decide_permission,
            session_history,
            read_session,
            read_session_thread,
            read_agent_thread,
            session_images,
            chat_path,
            chat_media,
            project_media,
            last_reply,
            search_conversations,
            handoff,
            handoff_ai,
            set_marks,
            set_mute,
            session_changes,
            day_recap,
            edit_collisions,
            day_activity,
            project_blueprint,
            start_prompt,
            map_prompt,
            map_cancel,
            map_target,
            map_project,
            fork_session,
            continue_session,
            start_project,
            delete_saved_copies,
            toggle_widget,
            open_dashboard,
            open_session,
            focus_session,
            show_session,
            assistant::available_project_editors,
            assistant::open_project_editor,
            continue_after_limit,
            session_diff,
            bakeoff_start,
            bakeoff_list,
            bakeoff_open,
            bakeoff_finish,
            mark_session_checked,
            shortcuts,
            send_reply,
            cancel_reply,
            dismiss_reply,
            task_start,
            task_start_with_files,
            local_status,
            local_search,
            local_pull,
            local_cancel,
            local_show,
            local_load,
            local_warm,
            local_remove,
            local_open,
            studio_view,
            studio_save,
            studio_get,
            studio_suggest,
            studio_research,
            studio_exists,
            studio_improve,
            packs_view,
            packs_checks,
            packs_choose,
            packs_draft,
            packs_starter,
            packs_install,
            packs_change,
            task_list,
            task_send,
            task_decide,
            task_allow_all,
            task_remote,
            claude_plugins,
            plugins_available,
            plugin_set_enabled,
            plugin_install,
            agent_clis,
            task_answer,
            task_set_model,
            task_stop,
            task_dismiss,
            remote_sessions,
            session_to_phone,
            task_queue,
            project_hide,
            project_links,
            project_link,
            refs::reference_list,
            refs::reference_role,
            refs::reference_add_folder,
            refs::reference_forget,
            project_show,
            task_unqueue,
            task_steer,
            task_interrupt,
            system_stats,
            refresh_usage,
            claude_models,
            copilot_models,
            codex_models,
            claude_catalog,
            agent_setup,
            task_worktree_accept,
            task_worktree_discard,
            voice_status,
            voice_install,
            voice_remove,
            voice_state,
            voice_hold,
            voice_context,
            voice_dictation,
            voice_clear,
            voice_compose,
            voice_sticky,
            voice_session,
            voice_new_session,
            assistant::voice_pic_preview,
            assistant::voice_pics,
            assistant::voice_attach,
            assistant::voice_attach_clipboard,
            assistant::voice_attach_file,
            assistant::voice_attach_screen,
            assistant::voice_detach,
            assistant::voice_follow,
            assistant::voice_follow_open,
            assistant::voice_follow_decide,
            assistant::voice_follow_allow_all,
            assistant::voice_follow_clear,
            open_microphone_settings,
            assistant::voice_confirm,
            assistant::voice_pick,
            assistant::voice_submit_text,
            assistant::voice_pause,
            assistant::voice_chat,
            assistant::voice_chat_extra,
            assistant::voice_focusable,
            assistant::voice_draft,
            assistant::voice_set_draft,
            assistant::voice_surface,
            assistant::voice_keep,
            assistant::voice_overlay_height,
            assistant::take_nav,
            tts_voices,
            tts_test,
            tts_stop,
            tts_status,
            tts_install,
            tts_remove,
            task_read_aloud,
            assistant::workspace_projects,
            assistant::project_missing,
            assistant::workspace_roots,
            assistant::workspace_add_root,
            assistant::workspace_remove_root,
            assistant::project_tree,
            assistant::project_find,
            assistant::project_file,
            assistant::project_reveal,
            preview::project_preview,
            assistant::task_changes,
            refs::chat_projects,
            assistant::project_branch,
            code::code_git,
            code::git_commit,
            code::git_sync,
            code::git_branch,
            code::git_pr,
            code::git_pick,
            code::code_log,
            code::code_commit,
            code::code_blob,
            code::code_search,
            workspace_folders,
            workspace_add_folder,
            workspace_clone,
            workspace_forget_folder
        ])
        .setup(|app| {
            let home = app.path().home_dir()?;
            let data = match std::env::var_os("AGENTPULSE_DATA_DIR").filter(|_| cfg!(debug_assertions)) {
                Some(dir) => PathBuf::from(dir),
                None => app.path().app_local_data_dir()?,
            };
            let live: LiveStore = Arc::new(Mutex::new(HashMap::new()));
            let approvals: events::Approvals = Arc::new(Mutex::new(HashMap::new()));
            // Answers left from a previous run have no hook waiting for them.
            events::clear_stale_decisions(&data.join("decisions"));
            packs::store::purge_sessions(&data.join("packs"));
            let _ = std::fs::remove_dir_all(data.join("attachments"));
            let script_path = data.join("hooks").join("notify.ps1");
            let _ = install_script(&script_path);
            // Point an existing login item at this copy of the app (it may have been registered
            // by an older install or another folder). Dev builds never register themselves.
            if !cfg!(debug_assertions) {
                use tauri_plugin_autostart::ManagerExt;
                let a = app.autolaunch();
                if a.is_enabled().unwrap_or(false) {
                    let _ = a.enable();
                }
            }
            let widget_flag = data.join("widget-visible");
            let (voice_keys, voice_keys_rx) = std::sync::mpsc::channel::<bool>();
            let mutes_path = data.join("mutes.json");
            let groups_path = data.join("groups.json");
            let hidden_path = data.join("hidden-projects.json");
            let turns = Arc::new(snapshot::Store::load(&data));
            app.manage(AppState {
                turns: turns.clone(),
                previews: Default::default(),
                mutes: Mutex::new(mutes::load(&mutes_path)),
                mutes_path,
                groups_path,
                hidden: Mutex::new(hidden::load(&hidden_path)),
                links: Mutex::new(links::load(&data.join("project-links.json"))),
                links_path: data.join("project-links.json"),
                hidden_path,
                pics: Mutex::new(Vec::new()),
                draft: Mutex::new(String::new()),
                chat_extra: Mutex::new(Vec::new()),
                home_box: std::sync::atomic::AtomicBool::new(false),
                claude_dir: logs::claude_dir(&home),
                codex_dir: logs::codex_dir(&home),
                pack_offer: Default::default(),
                roots: logs::roots(&home),
                cache: Mutex::new(logs::LogCache::default()),
                live: live.clone(),
                replies: actions::Replies::default(),
                memory: Mutex::new(context::Memory::default()),
                tasks: {
                    let tasks = workspace::Tasks::default();
                    let exited = live.clone();
                    tasks.set_on_exit(Arc::new(move |session| {
                        if let Ok(mut store) = exited.lock() {
                            events::mark_exited(&mut store, session, Timestamp::now());
                        }
                    }));
                    let (handle, store) = (app.handle().clone(), turns.clone());
                    tasks.set_on_turn(Arc::new(move |folder, session, begin| {
                        timeline::note_turn(&handle, &store, &folder.to_string_lossy(), session, begin);
                    }));
                    tasks
                },
                speech: speech::Speech::new(data.join("voice")),
                tts: tts::Tts::default(),
                piper: piper::Piper::new(data.join("tts")),
                voice: voice::Voice::default(),
                voice_keys,
                voice_key: Mutex::new(None),
                folders: Mutex::new(folders::load(&data.join("folders.json"))),
                folders_path: data.join("folders.json"),
                follow: Mutex::new(None),
                project_roots: Mutex::new(folders::load_roots(&data.join("project-roots.json"))),
                project_roots_path: data.join("project-roots.json"),
                nav: Mutex::new(None),
                states: Mutex::new(HashMap::new()),
                script_path,
                claude_limits_path: data.join("claude-limits.json"),
                claude_models: Mutex::new(Vec::new()),
                claude_catalog: Mutex::new(Vec::new()),
                copilot_models: Mutex::new(Vec::new()),
                codex_models: Default::default(),
                copilot_probe_dir: data.join("copilot-probe"),
                claude_probe: Mutex::new(limits::usage_from_snapshot(&std::fs::read_to_string(data.join("claude-usage.json")).unwrap_or_default())),
                claude_usage_path: data.join("claude-usage.json"),
                claude_probe_tried: std::sync::atomic::AtomicBool::new(false),
                codex_probe: Mutex::new(Vec::new()),
                machine: Mutex::new(system::Sampler::default()),
                settings: Mutex::new(settings::load(&data.join("settings.json"))),
                github: Mutex::new(None),
                github_progress: github::Progress::default(),
                github_gate: Mutex::new(()),
                stopped: Mutex::new(HashMap::new()),
                settings_path: data.join("settings.json"),
                approvals: approvals.clone(),
                decisions_dir: data.join("decisions"),
                widget_flag: widget_flag.clone(),
                unchecked: Mutex::new(HashSet::new()),
                organize: Mutex::new(library::load(&data.join("organize.json"))),
                organize_path: data.join("organize.json"),
                saved_dir: data.join("saved"),
                attachments_dir: data.join("attachments"),
                bakeoff_path: data.join("bakeoffs.json"),
            });
            for window in app.config().app.windows.clone() {
                tauri::WebviewWindowBuilder::from_config(app.handle(), &window)?.build()?;
            }
            #[cfg(windows)]
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.set_decorations(false);
                if let Ok(handle) = main.hwnd() {
                    system::set_taskbar_icon(handle.0 as isize);
                }
            }
            if !std::env::args().any(|a| a == MINIMIZED_FLAG) {
                show_main(app.handle());
            }
            if widget_flag.exists() {
                if let Some(w) = app.get_webview_window("widget") {
                    let _ = w.show();
                }
            }

            let open = MenuItem::with_id(app, "open", "Open Jharoka", true, None::<&str>)?;
            use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
            let hotkey = app.global_shortcut().on_shortcut(WIDGET_HOTKEY, |app, _, e| {
                if e.state == ShortcutState::Pressed {
                    toggle_widget(app.clone());
                }
            });
            // Another program may own the combo: the app still works, the menu just doesn't offer it.
            let widget_label = match hotkey {
                Ok(()) => format!("Toggle floating widget ({WIDGET_HOTKEY})"),
                Err(e) => {
                    eprintln!("[agentpulse] widget hotkey unavailable: {e}");
                    "Toggle floating widget".to_string()
                }
            };
            let widget = MenuItem::with_id(app, "widget", widget_label, true, None::<&str>)?;
            let jump_key = app.global_shortcut().on_shortcut(JUMP_HOTKEY, |app, _, e| {
                if e.state == ShortcutState::Pressed {
                    jump_to_waiting(app);
                }
            });
            let jump_label = match jump_key {
                Ok(()) => format!("Jump to who is waiting ({JUMP_HOTKEY})"),
                Err(e) => {
                    eprintln!("[agentpulse] jump hotkey unavailable: {e}");
                    "Jump to who is waiting".to_string()
                }
            };
            let jump = MenuItem::with_id(app, "jump", jump_label, true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &widget, &jump, &quit])?;
            TrayIconBuilder::with_id("main")
                .icon(tray_icon(QUIET, false))
                .tooltip("Jharoka")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "widget" => toggle_widget(app.clone()),
                    "jump" => jump_to_waiting(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            let events_file = data.join("events.jsonl");
            events::spawn_watcher(app.handle().clone(), events_file, live, approvals, on_alert, timeline::hook_listener(app.handle().clone(), turns));
            spawn_voice_worker(app.handle().clone(), voice_keys_rx);
            if let Err(e) = apply_voice_hotkey(app.handle()) {
                eprintln!("[agentpulse] voice hotkey: {e}");
            }
            spawn_monitor(app.handle().clone());
            spawn_github_refresher(app.handle().clone());
            spawn_keeper(app.handle().clone());
            spawn_alerter(app.handle().clone(), data.join("alerts-sent.json"));
            spawn_usage_probe(app.handle().clone());
            spawn_model_probe(app.handle().clone());
            Ok(())
        })
        // Closing a window hides it; "Quit" in the tray menu exits.
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
                if window.label() == "widget" {
                    remember_widget(window.app_handle(), false);
                }
            }
            // Opening the dashboard = you've seen the board: the badge goes away.
            WindowEvent::Focused(true) if window.label() == "main" => {
                if let Ok(mut u) = window.app_handle().state::<AppState>().unchecked.lock() {
                    u.clear();
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building AgentPulse")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<AppState>().tasks.stop_all();
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn usage_is_asked_more_often_while_a_chat_works_and_once_after() {
        let m = |n: u64| std::time::Duration::from_secs(n * 60);
        assert!(!super::usage_due(m(14), false, false) && super::usage_due(m(15), false, false));
        assert!(!super::usage_due(m(2), true, false) && super::usage_due(m(3), true, false));
        assert!(!super::usage_due(std::time::Duration::from_secs(59), false, true) && super::usage_due(m(1), false, true));
    }

    use super::*;

    #[test]
    fn tray_icon_is_the_app_mark_braces_around_a_warm_prompt() {
        let px = tray_icon(QUIET, false).rgba().to_vec();
        let at = |x: usize, y: usize| &px[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4];
        assert_eq!(at(0, 0)[3], 0);
        assert_eq!(at(16, 2), &[23, 24, 27, 255]);
        assert_eq!(at(5, 10), &[255, 255, 255, 255], "the left brace is white");
        assert_eq!(at(26, 10), &[255, 255, 255, 255], "the right brace mirrors it");
        assert_eq!(at(18, 16), &[255, 122, 77, 255], "the prompt is warm");
        assert_eq!(&at(10, 16)[..3], &[23, 24, 27], "between brace and prompt is dark");
    }

    #[test]
    fn each_status_is_only_a_lamp_in_the_lower_corner() {
        let quiet = tray_icon(QUIET, false).rgba().to_vec();
        for light in [WORKING, NEEDS_YOU] {
            let px = tray_icon(light, false).rgba().to_vec();
            assert_eq!(&px[(25 * 32 + 25) * 4..(25 * 32 + 25) * 4 + 3], &light);
            assert_eq!(&px[(16 * 32 + 16) * 4..(16 * 32 + 16) * 4 + 4], &quiet[(16 * 32 + 16) * 4..(16 * 32 + 16) * 4 + 4], "the logo itself never changes");
        }
        assert_ne!(tray_icon(QUIET, false).rgba(), tray_icon(NEEDS_YOU, false).rgba());
    }

    #[test]
    fn unchecked_badge_is_a_green_dot_cut_into_the_corner() {
        let px = tray_icon(QUIET, true).rgba().to_vec();
        let at = |x: usize, y: usize| &px[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4];
        assert_eq!(at(25, 6), &[0x34, 0xd3, 0x99, 255]);
        assert_eq!(at(19, 6)[3], 0);
    }

    #[test]
    fn taskbar_badge_is_a_green_circle_with_the_count() {
        let px = badge_icon(1).rgba().to_vec();
        let at = |x: usize, y: usize| &px[(y * 32 + x) * 4..(y * 32 + x) * 4 + 4];
        assert_eq!(at(0, 0)[3], 0); // round
        assert_eq!(at(16, 30), &[0x05, 0x96, 0x69, 255]); // green body
        assert_eq!(&at(15, 7)[..3], &[255, 255, 255]); // top of the "1" (middle column, first row)
        assert_eq!(&at(11, 7)[..3], &[0x05, 0x96, 0x69]); // left of it is empty in a "1"
        // past nine: "9+", and it must differ from a single digit
        assert_ne!(badge_icon(12).rgba(), badge_icon(9).rgba());
    }

    #[test]
    fn tray_status_counts_everything_that_runs() {
        let now = Timestamp::now();
        let l = |state| events::Live { state, since: now, project: "p".into(), message: String::new(), terminal: None, agent_pid: None };
        let live = HashMap::from([("a".to_string(), l(State::NeedsYou)), ("gone".to_string(), l(State::Ended))]);
        let logs = HashMap::from([("cx".to_string(), stats::LogState { state: "working", provider: Provider::Codex, project: "p".into() })]);
        let (color, tip, badge) = tray_status(&live, &logs, &["s".into(), "gone".into()], 2);
        assert_eq!((color, tip.as_str(), badge), (NEEDS_YOU, "Jharoka: 1 needs you, 2 finished, not checked yet, 1 working, 1 sub-agent running", 2));
        assert_eq!(tray_status(&HashMap::new(), &HashMap::new(), &[], 0), (QUIET, "Jharoka: all quiet".to_string(), 0));
        assert_eq!(tray_status(&HashMap::new(), &HashMap::new(), &["s".into()], 0).0, WORKING);
    }
}

#[cfg(test)]
mod finished_tests {
    use super::*;
    use workspace::Status;

    #[test]
    fn an_in_app_chat_alerts_once_when_its_turn_ends() {
        let mut busy = HashSet::new();
        let mut look = |s| newly_finished(&mut busy, [("t1", s)].into_iter()).len();
        let seen = [Status::Idle, Status::Working, Status::Waiting, Status::Idle, Status::Idle, Status::Working, Status::Error, Status::Working, Status::Stopped].map(&mut look);
        assert_eq!(seen, [0, 0, 0, 1, 0, 0, 1, 0, 0]);
    }
}
