use crate::images::Image;
use crate::intent::Intent;
use crate::voice::Callbacks;
use crate::workspace::{self, Status};
use crate::{AppState, actions, blocking, folders, logs, starter};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State as TauriState};

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Nav {
    pub page: String,
    pub project: String,
    pub prompt: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Project {
    pub name: String,
    pub path: String,
    pub source: &'static str,
}

pub fn merge_projects(added: Vec<folders::Folder>, recent: Vec<(String, String)>, found: Vec<folders::Folder>) -> Vec<Project> {
    let mut out: Vec<Project> = Vec::new();
    let mut take = |name: String, path: String, source: &'static str| {
        if !out.iter().any(|p| p.name == name) {
            out.push(Project { name, path, source });
        }
    };
    for f in added {
        take(f.name, f.path, "added");
    }
    for (name, path) in recent {
        take(name, path, "recent");
    }
    for f in found {
        take(f.name, f.path, "found");
    }
    out.sort_by_key(|p| p.name.to_lowercase());
    out
}

pub fn plausible_project(name: &str, path: &Path, home: Option<&Path>) -> bool {
    let looks_like_an_id = name.len() >= 12 && name.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    let scratch = std::env::temp_dir();
    name.chars().count() >= 2 && !looks_like_an_id && home.is_none_or(|h| !same_folder(h, path)) && !path.starts_with(&scratch) && path.is_dir()
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let trim = |p: &Path| p.to_string_lossy().trim_end_matches(['/', '\\']).to_ascii_lowercase();
    trim(a) == trim(b)
}

fn recent_folders(state: &AppState) -> Vec<(String, String)> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let Ok(cache) = state.cache.lock() else { return Vec::new() };
    let mut latest: HashMap<String, (Option<jiff::Timestamp>, String)> = HashMap::new();
    for meta in cache.meta().values().filter(|m| !m.cwd.is_empty()) {
        let name = logs::project_name(&meta.cwd);
        if name != "unknown" && plausible_project(&name, Path::new(&meta.cwd), home.as_deref()) && latest.get(&name).is_none_or(|(ts, _)| meta.last_ts > *ts) {
            latest.insert(name, (meta.last_ts, meta.cwd.clone()));
        }
    }
    latest.into_iter().map(|(name, (_, cwd))| (name, cwd)).collect()
}

pub fn known_projects(state: &AppState) -> Vec<Project> {
    let added = state.folders.lock().map(|f| f.clone()).unwrap_or_default();
    let roots = state.project_roots.lock().map(|r| r.clone()).unwrap_or_default();
    let found = roots.iter().flat_map(|root| folders::discover(Path::new(root))).collect();
    merge_projects(added, recent_folders(state), found)
}

pub fn project_names(state: &AppState) -> Vec<String> {
    known_projects(state).into_iter().map(|p| p.name).collect()
}

pub fn folder_of(state: &AppState, name: &str) -> Option<String> {
    known_projects(state).into_iter().find(|p| p.name == name).map(|p| p.path)
}

pub fn request_nav(state: &AppState, nav: Nav) {
    if let Ok(mut slot) = state.nav.lock() {
        *slot = Some(nav);
    }
}

pub fn summary(tasks: &[workspace::Task], other_working: usize, other_waiting: usize) -> String {
    let count = |status: Status| tasks.iter().filter(|t| t.status == status).count();
    let (working, waiting, idle) = (count(Status::Working), count(Status::Waiting), count(Status::Idle));
    let plural = |n: usize, one: &str, many: &str| if n == 1 { format!("{n} {one}") } else { format!("{n} {many}") };
    let mut parts = Vec::new();
    if working > 0 {
        parts.push(format!("{} working", plural(working, "task", "tasks")));
    }
    if waiting > 0 {
        parts.push(format!("{} waiting for your OK", plural(waiting, "task", "tasks")));
    }
    if idle > 0 {
        parts.push(format!("{} ready for your next message", plural(idle, "task", "tasks")));
    }
    if other_working > 0 {
        parts.push(format!("{} working elsewhere", plural(other_working, "session", "sessions")));
    }
    if other_waiting > 0 {
        parts.push(format!("{} elsewhere {}", plural(other_waiting, "session", "sessions"), if other_waiting == 1 { "needs you" } else { "need you" }));
    }
    if parts.is_empty() { "Nothing is running.".into() } else { format!("{}.", parts.join(", ")) }
}

fn status_text(state: &AppState) -> String {
    let (working, waiting) = state.states.lock().map_or((0, 0), |s| (s.values().filter(|v| **v == "working").count(), s.values().filter(|v| **v == "needs_you").count()));
    summary(&state.tasks.list(), working, waiting)
}

pub fn start_task(app: &AppHandle, state: &AppState, project: &str, prompt: &str, resume: Option<&str>, model: Option<&str>, images: &[Image]) -> Result<String, String> {
    let folder = match resume {
        Some(id) => {
            let (meta, running) = crate::session_info(state, id)?;
            if running {
                return Err("This session is open somewhere else. Close it there first.".into());
            }
            if logs::project_name(&meta.cwd) != project {
                return Err("That session belongs to another project.".into());
            }
            crate::mark_checked(state, id);
            meta.cwd
        }
        None => folder_of(state, project).ok_or("This project's folder is unknown.")?,
    };
    let dir = starter::existing_dir(&folder)?;
    let handle = app.clone();
    let on_ask: workspace::OnAsk = Arc::new(move |project, pending| crate::notify_task_waiting(&handle, project, pending));
    state.tasks.start(project, &dir, resume, model, prompt, images, on_ask)
}

fn clone_by_voice(app: &AppHandle, state: &AppState, repo: &str) -> Result<String, String> {
    let (url, name) = folders::parse_repo(repo)?;
    if folder_of(state, &name).is_some() {
        return Err(format!("A project named {name} already exists."));
    }
    let Some(parent) = crate::pick_folder(app, "Choose where to clone into") else { return Err("No folder was chosen, so nothing was cloned.".into()) };
    let target: PathBuf = starter::existing_dir(&parent.to_string_lossy())?.join(&name);
    if target.exists() {
        return Err(format!("{} already exists.", target.display()));
    }
    state.voice.busy(&format!("Cloning {name}…"));
    actions::clone_repo(&url, &target)?;
    crate::remember_folder(state, starter::existing_dir(&target.to_string_lossy())?)?;
    Ok(format!("Cloned {name}."))
}

pub fn run_intent(app: &AppHandle, intent: Intent) -> Result<String, String> {
    let state = app.state::<AppState>();
    match intent {
        Intent::Run { project, prompt } => {
            if state.settings.lock().is_ok_and(|s| s.voice.auto_start) {
                if let Some(open) = state.tasks.list().into_iter().rev().find(|t| t.status == Status::Idle && t.project == project) {
                    state.tasks.send(&open.id, &prompt, &[])?;
                    return Ok(format!("Sent to the open chat in {project}."));
                }
                start_task(app, &state, &project, &prompt, None, None, &[])?;
                return Ok(format!("Started a task in {project}."));
            }
            start_task(app, &state, &project, &prompt, None, None, &[])?;
            request_nav(&state, Nav { page: "work".into(), project: project.clone(), prompt: String::new() });
            crate::show_main(app);
            Ok(format!("Started a task in {project}."))
        }
        Intent::Open { project } => {
            if folder_of(&state, &project).is_none() {
                return Err(format!("I don't know a project called {project}."));
            }
            request_nav(&state, Nav { page: "work".into(), project: project.clone(), prompt: String::new() });
            crate::show_main(app);
            Ok(format!("Opened {project}."))
        }
        Intent::Clone { repo } => clone_by_voice(app, &state, &repo),
        Intent::Stop { project } => {
            let open: Vec<String> = state.tasks.list().into_iter().filter(|t| t.project == project && matches!(t.status, Status::Working | Status::Waiting | Status::Idle)).map(|t| t.id).collect();
            if open.is_empty() {
                return Err(format!("No task is running in {project}."));
            }
            open.iter().try_for_each(|id| state.tasks.stop(id))?;
            Ok(format!("Stopped {} in {project}.", if open.len() == 1 { "the task".to_string() } else { format!("{} tasks", open.len()) }))
        }
        Intent::Compare { project, prompt } => {
            if folder_of(&state, &project).is_none() {
                return Err(format!("I don't know a project called {project}."));
            }
            request_nav(&state, Nav { page: "compare".into(), project: project.clone(), prompt });
            crate::show_main(app);
            Ok(format!("Opened Compare for {project}. Check the agents and start it there."))
        }
        Intent::Status => Ok(status_text(&state)),
        Intent::Unknown { .. } | Intent::Confirm | Intent::Cancel => Err("That isn't something I can do yet.".into()),
    }
}

fn finish(app: &AppHandle, result: Result<String, String>) {
    let state = app.state::<AppState>();
    match result {
        Ok(outcome) => state.voice.finish_ok(outcome),
        Err(error) => state.voice.finish_err(error),
    }
    crate::speak_view(app, &state.voice.view());
}

fn words(text: &str) -> Vec<String> {
    text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(String::from).collect()
}

/// Which option of a question the spoken words choose: "the second one", the option's own words,
/// or "yes" / "no" for options that start that way. Nothing when it is unclear or ambiguous.
pub fn pick_option(options: &[String], heard: &str) -> Option<usize> {
    let said = words(heard);
    if said.is_empty() || options.is_empty() {
        return None;
    }
    if said.len() <= 6 {
        if said.iter().any(|w| w == "last") {
            return Some(options.len() - 1);
        }
        const ORDINALS: [[&str; 3]; 4] = [["first", "1", "one"], ["second", "2", "two"], ["third", "3", "three"], ["fourth", "4", "four"]];
        for pass in [0..2, 2..3] {
            let hit = ORDINALS.iter().position(|names| names[pass.clone()].iter().any(|n| said.iter().any(|w| w == n)));
            if let Some(at) = hit.filter(|&i| i < options.len()) {
                return Some(at);
            }
        }
    }
    let phrase = format!(" {} ", said.join(" "));
    let contained: Vec<usize> = (0..options.len()).filter(|&i| {
        let label = words(&options[i]).join(" ");
        !label.is_empty() && phrase.contains(&format!(" {label} "))
    }).collect();
    if let [only] = contained[..] {
        return Some(only);
    }
    if contained.len() > 1 {
        return None;
    }
    let lead: Vec<usize> = (0..options.len()).filter(|&i| words(&options[i]).first() == said.first()).collect();
    if let [only] = lead[..] { Some(only) } else { None }
}

fn answer_by_voice(app: &AppHandle, heard: &str) -> Option<Result<String, String>> {
    let state = app.state::<AppState>();
    for task in state.tasks.list().into_iter().rev().filter(|t| t.status == Status::Waiting) {
        for pending in task.pending.iter().filter(|p| p.kind == "question") {
            let [question] = &pending.questions[..] else { continue };
            if question.multi_select {
                continue;
            }
            let labels: Vec<String> = question.options.iter().map(|o| o.label.clone()).collect();
            let Some(at) = pick_option(&labels, heard) else { continue };
            let answers = HashMap::from([(question.question.clone(), labels[at].clone())]);
            return Some(state.tasks.answer(&task.id, &pending.request_id, &answers).map(|_| format!("Answered “{}” in {}.", labels[at], task.project)));
        }
    }
    None
}

pub fn callbacks(app: &AppHandle) -> Callbacks {
    let executor = app.clone();
    let announcer = app.clone();
    let refiner = app.clone();
    let answerer = app.clone();
    Callbacks {
        refine: Arc::new(move |text, names| crate::smart::interpret(&refiner, text, names)),
        execute: Arc::new(move |intent| {
            let app = executor.clone();
            std::thread::spawn(move || {
                let result = run_intent(&app, intent);
                finish(&app, result);
            });
        }),
        announce: Arc::new(move |view| crate::speak_view(&announcer, view)),
        answer: Arc::new(move |heard| answer_by_voice(&answerer, heard)),
    }
}

#[tauri::command]
pub async fn voice_confirm(app: AppHandle, project: Option<String>) -> Result<(), String> {
    let handle = app.clone();
    blocking(app, move |state| {
        let names = project_names(state);
        let intent = state.voice.take_pending(project.as_deref(), &names)?;
        let result = run_intent(&handle, intent);
        let reply = result.clone().map(|_| ());
        finish(&handle, result);
        reply
    })
    .await
}

fn project_root(state: &AppState, project: &str) -> Result<PathBuf, String> {
    let folder = folder_of(state, project).ok_or("This project's folder is unknown.")?;
    starter::existing_dir(&folder)?.canonicalize().map_err(|_| "This project's folder is no longer on this computer.".to_string())
}

#[tauri::command]
pub async fn project_tree(app: AppHandle, project: String, path: String) -> Result<Vec<crate::browse::Entry>, String> {
    blocking(app, move |state| crate::browse::list(&project_root(state, &project)?, &path)).await
}

#[tauri::command]
pub async fn project_find(app: AppHandle, project: String, query: String) -> Result<Vec<crate::browse::Found>, String> {
    blocking(app, move |state| Ok(crate::browse::find(&project_root(state, &project)?, &query))).await
}

#[tauri::command]
pub async fn project_file(app: AppHandle, project: String, path: String) -> Result<crate::browse::FileView, String> {
    blocking(app, move |state| crate::browse::read(&project_root(state, &project)?, &path)).await
}

#[tauri::command]
pub async fn project_branch(app: AppHandle, project: String) -> Result<Option<String>, String> {
    blocking(app, move |state| {
        let root = project_root(state, &project)?;
        let branch = actions::git_in(&root.to_string_lossy(), &["rev-parse", "--abbrev-ref", "HEAD"]).ok().map(|b| b.trim().to_string());
        Ok(branch.filter(|b| !b.is_empty() && b.len() <= 120))
    })
    .await
}

#[tauri::command]
pub async fn task_changes(app: AppHandle, id: String) -> Result<actions::Changes, String> {
    blocking(app, move |state| actions::git_changes(&state.tasks.folder(&id)?.to_string_lossy())).await
}

#[tauri::command]
pub async fn voice_submit_text(app: AppHandle, text: String) -> Result<(), String> {
    let handle = app.clone();
    blocking(app, move |state| {
        state.voice.submit_text(&text, project_names(state), callbacks(&handle))?;
        crate::show_voice_overlay(&handle);
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn voice_overlay_height(app: AppHandle, height: f64) {
    crate::place_voice_overlay(&app, height.clamp(100.0, 360.0));
}

#[tauri::command]
pub fn take_nav(state: TauriState<'_, AppState>) -> Option<Nav> {
    state.nav.lock().ok().and_then(|mut slot| slot.take())
}

#[tauri::command]
pub async fn workspace_projects(app: AppHandle) -> Result<Vec<Project>, String> {
    blocking(app, |state| Ok(known_projects(state))).await
}

#[tauri::command]
pub fn workspace_roots(state: TauriState<'_, AppState>) -> Vec<String> {
    state.project_roots.lock().map(|r| r.clone()).unwrap_or_default()
}

#[tauri::command]
pub async fn workspace_add_root(app: AppHandle) -> Result<Option<String>, String> {
    let handle = app.clone();
    blocking(app, move |state| {
        let Some(picked) = crate::pick_folder(&handle, "Choose a folder that holds your projects") else { return Ok(None) };
        let dir = starter::existing_dir(&picked.to_string_lossy())?;
        let mut roots = state.project_roots.lock().map_err(|e| e.to_string())?;
        let mut next = roots.clone();
        let added = folders::add_root(&mut next, dir)?;
        folders::save_roots(&state.project_roots_path, &next)?;
        *roots = next;
        Ok(Some(added))
    })
    .await
}

#[tauri::command]
pub fn workspace_remove_root(state: TauriState<'_, AppState>, path: String) -> Result<(), String> {
    let mut roots = state.project_roots.lock().map_err(|e| e.to_string())?;
    let mut next = roots.clone();
    next.retain(|r| *r != path);
    if next.len() == roots.len() {
        return Err("That folder isn't on the list.".into());
    }
    folders::save_roots(&state.project_roots_path, &next)?;
    *roots = next;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn spoken_words_choose_an_option_only_when_it_is_clear() {
        let options: Vec<String> = ["Use the cache", "Skip it", "Yes, add tests"].iter().map(|s| s.to_string()).collect();
        assert_eq!(super::pick_option(&options, "the second one"), Some(1));
        assert_eq!(super::pick_option(&options, "let's use the cache please"), Some(0));
        assert_eq!(super::pick_option(&options, "yes"), Some(2));
        assert_eq!(super::pick_option(&options, "the last one"), Some(2));
        assert_eq!(super::pick_option(&options, "use the cache, skip it"), None);
        assert_eq!(super::pick_option(&options, "banana"), None);
        assert_eq!(super::pick_option(&options, ""), None);
    }

    use super::*;

    fn task(status: Status) -> workspace::Task {
        let dir = std::env::temp_dir();
        let mut t = workspace::Task::new("t1".into(), "demo".into(), &dir).unwrap();
        t.status = status;
        t
    }

    fn folder(name: &str, path: &str) -> folders::Folder {
        folders::Folder { name: name.into(), path: path.into() }
    }

    #[test]
    fn added_folders_beat_recent_ones_which_beat_found_ones() {
        let merged = merge_projects(
            vec![folder("api", "/added/api")],
            vec![("api".into(), "/recent/api".into()), ("web".into(), "/recent/web".into())],
            vec![folder("web", "/found/web"), folder("Docs", "/found/docs")],
        );
        let view: Vec<(&str, &str, &str)> = merged.iter().map(|p| (p.name.as_str(), p.path.as_str(), p.source)).collect();
        assert_eq!(view, [("api", "/added/api", "added"), ("Docs", "/found/docs", "found"), ("web", "/recent/web", "recent")]);
    }

    #[test]
    fn ids_home_folders_scratch_folders_and_missing_folders_are_not_projects() {
        let real = std::env::current_dir().unwrap();
        let elsewhere = real.join("not-home");
        assert!(plausible_project("AgentPulse", &real, Some(&elsewhere)));
        assert!(plausible_project("B2C_FE", &real, None));
        assert!(!plausible_project("AgentPulse", &real, Some(&real)));
        assert!(!plausible_project("AgentPulse", &real.join("gone"), None));
        assert!(!plausible_project("b246b4fb-b3d9-43fc-89e0-b32f51b963c5", &real, None));
        assert!(!plausible_project("x", &real, None));
        let scratch = std::env::temp_dir().join(format!("jharoka-sandbox-{}", std::process::id()));
        std::fs::create_dir_all(&scratch).unwrap();
        assert!(!plausible_project("jharoka-sandbox", &scratch, None));
        std::fs::remove_dir_all(&scratch).unwrap();
    }

    #[test]
    fn the_status_line_counts_what_is_going_on() {
        assert_eq!(summary(&[], 0, 0), "Nothing is running.");
        assert_eq!(summary(&[task(Status::Working)], 0, 0), "1 task working.");
        let many = [task(Status::Working), task(Status::Working), task(Status::Waiting), task(Status::Idle), task(Status::Stopped)];
        assert_eq!(summary(&many, 1, 2), "2 tasks working, 1 task waiting for your OK, 1 task ready for your next message, 1 session working elsewhere, 2 sessions elsewhere need you.");
    }
}
