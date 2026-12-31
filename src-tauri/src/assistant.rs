use crate::images::Image;
use crate::intent::Intent;
use crate::voice::Callbacks;
use crate::workspace::{self, Status};
use crate::{AppState, actions, blocking, folders, isolation, logs, packs, starter};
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
    pub task: String,
    pub session: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Project {
    pub name: String,
    pub path: String,
    pub source: &'static str,
    pub group: String,
    /// When a chat last ran in this project (any agent), in milliseconds; 0 when unknown.
    pub last: i64,
    pub hidden: bool,
}

pub fn merge_projects(added: Vec<folders::Folder>, recent: Vec<(String, String)>, found: Vec<folders::Folder>) -> Vec<Project> {
    let mut out: Vec<Project> = Vec::new();
    let mut take = |name: String, path: String, source: &'static str| {
        if !crate::bakeoff::is_run_folder(&name) && !out.iter().any(|p| p.name == name) {
            out.push(Project { name, path, source, group: String::new(), last: 0, hidden: false });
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
    let found = folders::found(&roots);
    merge_projects(added, recent_folders(state), found)
}

#[derive(Serialize)]
pub struct Missing {
    name: String,
    path: String,
}

/// Folders that chats were run in but that are gone now, so they can't be listed as projects.
pub fn missing_projects(state: &AppState) -> Vec<Missing> {
    let Ok(cache) = state.cache.lock() else { return Vec::new() };
    let mut seen = std::collections::BTreeSet::new();
    for meta in cache.meta().values().filter(|m| !m.cwd.is_empty()) {
        let name = logs::project_name(&meta.cwd);
        if name != "unknown" && !crate::bakeoff::is_run_folder(&name) && !Path::new(&meta.cwd).is_dir() && !Path::new(&meta.cwd).starts_with(std::env::temp_dir()) {
            seen.insert((name, meta.cwd.trim_end_matches(['/', '\\']).to_string()));
        }
    }
    seen.into_iter().take(60).map(|(name, path)| Missing { name, path }).collect()
}

#[tauri::command]
pub async fn project_missing(app: AppHandle) -> Result<Vec<Missing>, String> {
    blocking(app, |state| Ok(missing_projects(state))).await
}

pub fn project_names(state: &AppState) -> Vec<String> {
    known_projects(state).into_iter().map(|p| p.name).collect()
}

pub fn folder_of(state: &AppState, name: &str) -> Option<String> {
    if name == crate::local::NO_PROJECT {
        let dir = state.settings_path.parent()?.join(name);
        std::fs::create_dir_all(&dir).ok()?;
        return Some(dir.to_string_lossy().into_owned());
    }
    known_projects(state).into_iter().find(|p| p.name == name).map(|p| p.path).or_else(|| crate::refs::folder_named(state, name))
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

pub fn start_task(app: &AppHandle, state: &AppState, project: &str, prompt: &str, resume: Option<(&str, bool)>, model: Option<&str>, effort: Option<&str>, images: &[Image], extra: &[PathBuf]) -> Result<String, String> {
    let folder = match resume {
        Some((id, _)) => {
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
    start_in(app, state, project, &dir, prompt, resume, model, effort, false, None, false, images, extra)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Agent {
    Claude,
    Copilot,
    Codex,
}

impl Agent {
    pub fn named(name: Option<&str>) -> Agent {
        match name {
            Some("copilot") => Agent::Copilot,
            Some("codex") => Agent::Codex,
            _ => Agent::Claude,
        }
    }
}

pub struct NewChat {
    pub isolate: bool,
    pub lean: bool,
    pub agent: Agent,
    pub tools: Option<Vec<String>>,
    pub plain: bool,
}

pub fn start_new_task(app: &AppHandle, state: &AppState, project: &str, prompt: &str, resume: Option<&str>, model: Option<&str>, effort: Option<&str>, options: NewChat, images: &[Image]) -> Result<String, String> {
    let folder = folder_of(state, project).ok_or("This project's folder is unknown.")?;
    let dir = starter::existing_dir(&folder)?;
    let launch = |at: &Path| {
        match options.agent {
            Agent::Claude => start_in(app, state, project, at, prompt, resume.map(|r| (r, false)), model, effort, options.lean, options.tools.as_deref(), options.plain, images, &[]),
            other => start_other_in(app, state, other, project, at, resume, prompt, model, effort, options.plain, images),
        }
    };
    if !options.isolate {
        return launch(&dir);
    }
    let copy = isolation::prepare(&dir)?;
    match launch(Path::new(&copy.path)) {
        Ok(id) => state.tasks.set_worktree(&id, copy).map(|_| id),
        Err(e) => {
            let _ = isolation::discard(&copy);
            Err(e)
        }
    }
}

fn start_other_in(app: &AppHandle, state: &AppState, agent: Agent, project: &str, dir: &Path, resume: Option<&str>, prompt: &str, model: Option<&str>, effort: Option<&str>, plain: bool, images: &[Image]) -> Result<String, String> {
    let handle = app.clone();
    let on_ask: workspace::OnAsk = Arc::new(move |project, pending| crate::notify_task_waiting(&handle, project, pending));
    let run = |name: &str| if plain { None } else { pack_run(state, name, prompt, true) };
    match agent {
        Agent::Codex => state.tasks.start_codex(project, dir, resume, prompt, model, effort, images, run("codex"), on_ask),
        _ => state.tasks.start_copilot(project, dir, resume, prompt, model, effort, images, run("copilot"), on_ask),
    }
}

fn voice_extra(state: &AppState, project: &str) -> Vec<PathBuf> {
    state.chat_extra.lock().map(|names| names.iter().filter(|n| n.as_str() != project).filter_map(|n| folder_of(state, n)).map(PathBuf::from).collect()).unwrap_or_default()
}

fn start_in(app: &AppHandle, state: &AppState, project: &str, dir: &Path, prompt: &str, resume: Option<(&str, bool)>, model: Option<&str>, effort: Option<&str>, lean: bool, tools: Option<&[String]>, plain: bool, images: &[Image], extra: &[PathBuf]) -> Result<String, String> {
    let handle = app.clone();
    let on_ask: workspace::OnAsk = Arc::new(move |project, pending| crate::notify_task_waiting(&handle, project, pending));
    let logged = resume.and_then(|(id, _)| state.cache.lock().ok().and_then(|c| c.meta().get(id).and_then(|m| m.model.clone())));
    let model = crate::local::chat_model(model, logged.as_deref());
    let model = model.as_deref();
    let lean = lean || model.is_some_and(|m| crate::local::name_of(m).is_some());
    let mut run = if plain { None } else { pack_run(state, "claude", prompt, !lean) };
    if let (Some(run), false, Some(store)) = (run.as_mut(), lean, state.settings_path.parent().map(|d| d.join("packs"))) {
        let chosen = packs::studio::chat_tools(&store, resume.map(|(id, _)| id), tools);
        if !chosen.is_empty() {
            run.add_tools(chosen, &packs::studio::catalog(&state.claude_dir));
        }
    }
    let id = state.tasks.start(project, dir, resume, model, effort, lean, prompt, images, extra, run, on_ask)?;
    if state.settings.lock().is_ok_and(|s| s.remote_control) {
        let _ = state.tasks.set_remote(&id, true);
    }
    Ok(id)
}

fn pack_run(state: &AppState, agent: &str, prompt: &str, with_skills: bool) -> Option<packs::Run> {
    let settings = state.settings.lock().ok().map(|s| s.packs.clone()).filter(|p| p.auto)?;
    let store = state.settings_path.parent()?.join("packs");
    packs::Run::new(&store, &settings, agent, prompt, with_skills).ok()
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

fn project_or_context(state: &AppState, project: Option<&str>) -> Result<String, String> {
    let now = jiff::Timestamp::now();
    match project {
        Some(p) => Ok(p.to_string()),
        None => state.memory.lock().map_err(|e| e.to_string())?.last(now).map(|r| r.project.clone()).or_else(|| state.voice.screen_project()).ok_or("Tell me which project, for example “open it in VS Code” right after a chat finishes, or say its name.".into()),
    }
}

fn explore(state: &AppState, what: &str, project: Option<&str>, query: &str) -> Result<String, String> {
    let name = project_or_context(state, project)?;
    let folder = folder_of(state, &name).ok_or_else(|| format!("I don't know where {name} is."))?;
    match what {
        "about" => Ok(crate::explore::about(&name, &project_root(state, &name)?)),
        "commits" => crate::explore::commits(&folder),
        "branch" => crate::explore::branch(&folder),
        "find" => Ok(crate::explore::files(&project_root(state, &name)?, query)),
        _ => Err("I can't look that up yet.".into()),
    }
}

fn launch(state: &AppState, tool: &str, project: Option<&str>) -> Result<String, String> {
    let name = project_or_context(state, project)?;
    let folder = folder_of(state, &name).ok_or_else(|| format!("I don't know where {name} is."))?;
    match tool {
        "vscode" => actions::open_folder_in_vscode(&folder).map(|_| format!("Opened {name} in VS Code.")),
        "visualstudio" => actions::open_in_visual_studio(&folder).map(|m| format!("{m} ({name})")),
        "terminal" => actions::open_terminal(&folder).map(|_| format!("Opened a terminal in {name}.")),
        "explorer" => actions::open_explorer(&folder).map(|_| format!("Opened {name} in Explorer.")),
        _ => Err("I can't open that yet.".into()),
    }
}

#[tauri::command]
pub async fn available_project_editors(app: AppHandle) -> Result<Vec<actions::EditorOption>, String> {
    blocking(app, |_| actions::available_project_editors()).await
}

#[tauri::command]
pub async fn open_project_editor(app: AppHandle, project: String, editor: String) -> Result<String, String> {
    blocking(app, move |state| {
        let folder = folder_of(state, &project).ok_or_else(|| format!("I don't know where {project} is."))?;
        actions::open_project_editor(&folder, &editor)
    }).await
}

fn recall(app: &AppHandle, state: &AppState, what: &str, project: Option<&str>) -> Result<String, String> {
    let now = jiff::Timestamp::now();
    let found = state.memory.lock().map_err(|e| e.to_string())?.pipe_find(project, now).ok_or("I don't have a recent result to point to.")?;
    let task = state.tasks.list().into_iter().rev().find(|t| t.session_id.as_deref() == Some(found.session.as_str()));
    match what {
        "read" => {
            let text = match &task {
                Some(t) => state.tasks.reply_text(&t.id)?.unwrap_or_default(),
                None => crate::messages_of(state, crate::session_files(state)?.get(&found.session), &found.session).iter().rev().find(|m| m.role == "agent").map(|m| m.text.clone()).unwrap_or_default(),
            };
            if text.trim().is_empty() {
                return Err("There is no reply to read yet.".into());
            }
            let line = crate::tts::reply_excerpt(&text);
            let speak = state.settings.lock().map_err(|e| e.to_string())?.speak.clone();
            if speak.enabled {
                state.tts.speak(&line, &speak, &state.piper);
            }
            Ok(line)
        }
        "window" if task.is_none() => {
            crate::focus(state, &found.session)?;
            Ok(format!("Opened the window for {}.", found.project))
        }
        _ => {
            request_nav(state, Nav { page: "work".into(), project: found.project.clone(), task: task.as_ref().map(|t| t.id.clone()).unwrap_or_default(), session: if task.is_some() { String::new() } else { found.session.clone() }, ..Nav::default() });
            crate::show_main(app);
            Ok(format!("Showing the latest result in {}.", found.project))
        }
    }
}

const MAX_WAITING: usize = 10;

fn sync_screen(state: &AppState) {
    state.voice.set_screen(state.pics.lock().is_ok_and(|p| p.iter().any(|x| x.kind == "screen")));
}

pub fn clear_pics(state: &AppState) {
    if let Ok(mut p) = state.pics.lock() {
        p.clear();
    }
    sync_screen(state);
}

fn pic_infos(state: &AppState) -> Vec<crate::images::PicInfo> {
    state.pics.lock().map(|p| p.iter().map(|x| crate::images::PicInfo { name: x.name.clone(), kind: x.kind }).collect()).unwrap_or_default()
}

/// Hands the files waiting on the voice card or Home to `send` along with the prompt. They go back
/// on the list when nothing was sent.
pub fn with_waiting_files<T>(state: &AppState, prompt: &str, send: impl FnOnce(&str, &[Image]) -> Result<T, String>) -> Result<T, String> {
    let pics = state.pics.lock().map(|mut p| std::mem::take(&mut *p)).unwrap_or_default();
    sync_screen(state);
    let images: Vec<Image> = pics.iter().filter(|p| p.text.is_none()).map(|p| p.image.clone()).collect();
    let files: String = pics.iter().filter_map(|p| p.text.as_deref().or((p.image.media_type == "application/pdf").then_some("(attached as a document)")).map(|t| crate::images::marker(&p.name, t))).collect();
    let sent = send(&format!("{prompt}{files}"), &images);
    if sent.is_err() && !pics.is_empty() {
        if let Ok(mut p) = state.pics.lock() {
            *p = pics;
        }
        sync_screen(state);
    }
    sent
}

fn add_pic(state: &AppState, pic: crate::images::Pic) -> Result<Vec<crate::images::PicInfo>, String> {
    {
        let mut pics = state.pics.lock().map_err(|e| e.to_string())?;
        if pics.len() >= MAX_WAITING {
            return Err(format!("Attach at most {MAX_WAITING} files at a time."));
        }
        let size = |p: &crate::images::Pic| p.image.data.len() / 4 * 3 + p.text.as_ref().map_or(0, String::len);
        if pics.iter().map(size).sum::<usize>() + size(&pic) > crate::images::MAX_DOC_BYTES {
            return Err("The files together are larger than 32 MB.".into());
        }
        pics.push(pic);
    }
    sync_screen(state);
    Ok(pic_infos(state))
}

#[tauri::command]
pub fn voice_pics(state: TauriState<'_, AppState>) -> Vec<crate::images::PicInfo> {
    pic_infos(&state)
}

#[tauri::command]
pub fn voice_attach(state: TauriState<'_, AppState>, images: Vec<crate::images::Attachment>) -> Result<Vec<crate::images::PicInfo>, String> {
    for item in images {
        let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, item.data.as_bytes()).map_err(|_| "That isn't a readable image.".to_string())?;
        add_pic(&state, crate::images::doc_from_bytes(&item.name, &bytes)?)?;
    }
    Ok(pic_infos(&state))
}

#[tauri::command]
pub async fn voice_attach_clipboard(app: AppHandle) -> Result<Vec<crate::images::PicInfo>, String> {
    blocking(app, |state| add_pic(state, crate::images::pic_from_bytes("Pasted image", "image", &actions::clipboard_image()?)?)).await
}

#[tauri::command]
pub async fn voice_attach_file(app: AppHandle) -> Result<Vec<crate::images::PicInfo>, String> {
    let handle = app.clone();
    blocking(app, move |state| {
        use tauri_plugin_dialog::DialogExt;
        let picked = handle.dialog().file().set_title("Choose files").add_filter("Pictures, PDF, Word and text", &["png", "jpg", "jpeg", "gif", "webp", "pdf", "docx", "txt", "md", "csv", "json", "yaml", "yml", "toml", "xml", "html", "log", "rs", "ts", "tsx", "js", "py", "cs", "sql"]).blocking_pick_files().unwrap_or_default();
        for path in picked.into_iter().filter_map(|p| p.into_path().ok()) {
            if std::fs::metadata(&path).map_or(true, |m| m.len() > crate::images::MAX_DOC_BYTES as u64) {
                return Err("That file is larger than 32 MB.".into());
            }
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "File".into());
            add_pic(state, crate::images::doc_from_bytes(&name, &std::fs::read(&path).map_err(|e| e.to_string())?)?)?;
        }
        Ok(pic_infos(state))
    })
    .await
}

/// A picture of the window in front (or the whole screen), taken with Jharoka's own cards out of the way.
pub fn capture_pic(app: &AppHandle, whole: bool) -> Result<crate::images::Pic, String> {
    let overlay = app.get_webview_window("voice").filter(|w| w.is_visible().unwrap_or(false));
    if let Some(o) = &overlay {
        let _ = o.hide();
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    let shot = actions::capture_screen(whole);
    if let Some(o) = &overlay {
        let _ = o.show();
    }
    let (bytes, title) = shot?;
    let name = if whole || title.is_empty() { "Screenshot of the screen".to_string() } else { format!("Screenshot of {title}") };
    crate::images::pic_from_bytes(&name, "screen", &bytes)
}

#[tauri::command]
pub async fn voice_attach_screen(app: AppHandle, whole: bool) -> Result<Vec<crate::images::PicInfo>, String> {
    let handle = app.clone();
    blocking(app, move |state| add_pic(state, capture_pic(&handle, whole)?)).await
}

#[derive(Serialize)]
pub struct PicPreview {
    name: String,
    kind: &'static str,
    size: usize,
    image: Option<String>,
    text: Option<String>,
}

/// What a waiting file looks like: the picture itself, the start of a text file, or just its size.
#[tauri::command]
pub fn voice_pic_preview(state: TauriState<'_, AppState>, index: usize) -> Option<PicPreview> {
    let pics = state.pics.lock().ok()?;
    let p = pics.get(index)?;
    let is_picture = p.image.media_type.starts_with("image/");
    Some(PicPreview {
        name: p.name.clone(),
        kind: p.kind,
        size: p.image.data.len() / 4 * 3 + p.text.as_ref().map_or(0, String::len),
        image: is_picture.then(|| format!("data:{};base64,{}", p.image.media_type, p.image.data)),
        text: p.text.as_ref().map(|t| t.chars().take(2000).collect()),
    })
}

#[tauri::command]
pub fn voice_detach(state: TauriState<'_, AppState>, index: usize) -> Vec<crate::images::PicInfo> {
    if let Ok(mut p) = state.pics.lock() {
        if index < p.len() {
            p.remove(index);
        }
    }
    sync_screen(&state);
    pic_infos(&state)
}

pub fn run_intent(app: &AppHandle, intent: Intent) -> Result<String, String> {
    let state = app.state::<AppState>();
    match intent {
        Intent::Run { project, prompt } => {
            if cfg!(debug_assertions) && std::env::var_os("AGENTPULSE_VOICE_DRYRUN").is_some() {
                return Ok(dry_run(&state, &project, &prompt));
            }
            if let Some((id, agent)) = other_agent(&state, &project, &prompt) {
                crate::focus(&state, &id)?;
                return Ok(format!("{project} uses {agent}, which Jharoka can't send to yet, so I opened it. Say “ask Claude in {project} to…” to use Claude there."));
            }
            let background = state.settings.lock().is_ok_and(|s| s.voice.auto_start);
            let preferred = state.voice.take_chosen(&project);
            let candidates = session_candidates(&state, &project, preferred.as_deref().and_then(|p| p.strip_prefix("session:")));
            let outcome = with_waiting_files(&state, &prompt, |prompt, images| match pick_session(&project, &state.tasks.list(), &candidates, prompt, preferred.as_deref()) {
                Target::Task(id) => state.tasks.send(&id, prompt, images).map(|_| format!("Sent to the open chat in {project}.")),
                Target::Queue(id) if images.is_empty() => state.tasks.queue(&id, prompt, Vec::new(), "", Vec::new()).map(|_| format!("The chat in {project} is still working. I'll send it when it finishes.")),
                Target::Queue(_) => start_task(app, &state, &project, prompt, None, None, None, images, &voice_extra(&state, &project)).map(|_| format!("Started a new chat in {project}: the open one is still working and can't take pictures later.")),
                Target::Waiting => {
                    if let Ok(mut f) = state.follow.lock() {
                        *f = Some(project.clone());
                    }
                    Err(format!("{project} is waiting for your OK on something first. Answer that, then say this again."))
                }
                Target::Resume { session, .. } if candidates.iter().any(|c| c.id == session && c.tokens > BIG_CHAT_TOKENS) => {
                    let tokens = candidates.iter().find(|c| c.id == session).map_or(0, |c| c.tokens);
                    start_task(app, &state, &project, prompt, None, None, None, images, &voice_extra(&state, &project)).map(|_| format!("Started a new chat in {project}: the latest one already holds {}K tokens, and every step of a new task would read all of it again.", tokens / 1000))
                }
                Target::Resume { session, fork } => start_task(app, &state, &project, prompt, Some((&session, fork)), None, None, images, &voice_extra(&state, &project)).map(|_| {
                    let big = candidates.iter().find(|c| c.id == session).map_or(0, |c| c.tokens);
                    let heavy = if big > BIG_CHAT_TOKENS { format!(" It already holds {}K tokens, so each step costs more; ask for /compact when you can.", big / 1000) } else { String::new() };
                    format!("Continued the latest chat in {project}{}.{heavy}", if fork { " as a copy" } else { "" })
                }),
                Target::Busy { place } => start_task(app, &state, &project, prompt, None, None, None, images, &voice_extra(&state, &project)).map(|_| format!("Started a new chat in {project}: the latest one is busy in {place}.")),
                Target::New => start_task(app, &state, &project, prompt, None, None, None, images, &voice_extra(&state, &project)).map(|_| format!("Started a task in {project}.")),
            })?;
            if background {
                if let Ok(mut f) = state.follow.lock() {
                    *f = Some(project.clone());
                }
                crate::show_voice_overlay(app);
            } else {
                request_nav(&state, Nav { page: "work".into(), project: project.clone(), ..Nav::default() });
                crate::show_main(app);
            }
            Ok(outcome)
        }
        Intent::Open { project } => {
            if folder_of(&state, &project).is_none() {
                return Err(format!("I don't know a project called {project}."));
            }
            request_nav(&state, Nav { page: "work".into(), project: project.clone(), ..Nav::default() });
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
            request_nav(&state, Nav { page: "compare".into(), project: project.clone(), prompt, ..Nav::default() });
            crate::show_main(app);
            Ok(format!("Opened Compare for {project}. Check the agents and start it there."))
        }
        Intent::Status => Ok(status_text(&state)),
        Intent::Recall { what, project } => recall(app, &state, &what, project.as_deref()),
        Intent::Launch { tool, project } => launch(&state, &tool, project.as_deref()),
        Intent::Explore { what, project, query } => explore(&state, &what, project.as_deref(), &query),
        Intent::OpenApp { name } => {
            let (shown, path) = actions::find_app(&name).ok_or_else(|| format!("I can't find a program called {name} in the Start Menu."))?;
            actions::open_app(&path).map(|_| format!("Opening {shown}."))
        }
        Intent::Say { text } => Ok(text),
        Intent::Unknown { .. } | Intent::Confirm | Intent::Cancel => Err("That isn't something I can do yet.".into()),
    }
}

fn finish(app: &AppHandle, result: Result<String, String>) {
    let state = app.state::<AppState>();
    let asked = matches!(&result, Ok(text) if text.trim_end().ends_with('?')) && crate::smart::awaiting_answer();
    match result {
        Ok(outcome) => state.voice.finish_ok(outcome),
        Err(error) => state.voice.finish_err(error),
    }
    crate::speak_view(app, &state.voice.view());
    if asked {
        crate::open_answer(app, false);
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub id: String,
    pub busy: bool,
    pub place: String,
    pub open_somewhere: bool,
    /// How much of the model's context this conversation already fills.
    pub tokens: u64,
}

#[derive(Debug, PartialEq)]
pub enum Target {
    Task(String),
    Queue(String),
    Waiting,
    Resume { session: String, fork: bool },
    Busy { place: String },
    New,
}

fn asks_for_new(prompt: &str) -> bool {
    let start: Vec<String> = words(prompt).into_iter().take(8).collect();
    start.windows(2).any(|w| matches!((w[0].as_str(), w[1].as_str()), ("new" | "fresh", "chat" | "task" | "conversation" | "session")))
}

/// Where a spoken task for a project should go: the chat already open in Jharoka, else the
/// project's newest Claude session, else a new task. `sessions` is newest first.
pub fn pick_session(project: &str, tasks: &[workspace::Task], sessions: &[Candidate], prompt: &str, preferred: Option<&str>) -> Target {
    if asks_for_new(prompt) || preferred == Some("new") {
        return Target::New;
    }
    if let Some(wanted) = preferred.and_then(|p| p.strip_prefix("task:")) {
        match tasks.iter().find(|t| t.id == wanted).map(|t| t.status) {
            Some(Status::Idle) => return Target::Task(wanted.to_string()),
            Some(Status::Working) => return Target::Queue(wanted.to_string()),
            Some(Status::Waiting) => return Target::Waiting,
            _ => {}
        }
    }
    if let Some(wanted) = preferred.and_then(|p| p.strip_prefix("session:"))
        && let Some(s) = sessions.iter().find(|s| s.id == wanted)
    {
        return if s.busy { Target::Busy { place: s.place.clone() } } else { Target::Resume { session: s.id.clone(), fork: s.open_somewhere } };
    }
    let mine = || tasks.iter().rev().filter(|t| t.project == project);
    if let Some(t) = mine().find(|t| t.status == Status::Idle) {
        return Target::Task(t.id.clone());
    }
    if let Some(t) = mine().find(|t| t.status == Status::Working) {
        return Target::Queue(t.id.clone());
    }
    if mine().any(|t| t.status == Status::Waiting) {
        return Target::Waiting;
    }
    match sessions.first() {
        Some(s) if s.busy => Target::Busy { place: s.place.clone() },
        Some(s) => Target::Resume { session: s.id.clone(), fork: s.open_somewhere },
        None => Target::New,
    }
}

const OPEN_WINDOW_SECS: i64 = 600;
/// A conversation this long is not continued by a spoken task on its own: each step would re-read it.
const BIG_CHAT_TOKENS: u64 = 200_000;

/// A project whose newest conversation is with an agent Jharoka can read and open but not send to.
/// Saying "Claude" in the sentence, or asking for a new chat, overrides it.
pub fn routes_elsewhere(prompt: &str, newest: crate::logs::Provider) -> bool {
    newest != crate::logs::Provider::Claude && !words(prompt).iter().any(|w| w == "claude") && !asks_for_new(prompt)
}

fn other_agent(state: &AppState, project: &str, prompt: &str) -> Option<(String, &'static str)> {
    let rows = crate::all_sessions(state).ok()?;
    let newest = rows.iter().filter(|r| !r.saved && r.project.eq_ignore_ascii_case(project)).max_by(|a, b| a.last_active.cmp(&b.last_active))?;
    routes_elsewhere(prompt, newest.provider).then(|| (newest.id.clone(), newest.provider.label()))
}

fn dry_run(state: &AppState, project: &str, prompt: &str) -> String {
    let preferred = state.voice.take_chosen(project);
    let candidates = session_candidates(state, project, preferred.as_deref().and_then(|p| p.strip_prefix("session:")));
    let elsewhere = other_agent(state, project, prompt).map(|(_, agent)| agent);
    let target = pick_session(project, &state.tasks.list(), &candidates, prompt, preferred.as_deref());
    format!("[dry run] project={project} chosen={preferred:?} other_agent={elsewhere:?} candidates={candidates:?} target={target:?}")
}

fn place(entrypoint: &str) -> String {
    if entrypoint.contains("vscode") { "VS Code".into() } else if entrypoint == "visual-studio" { "Visual Studio".into() } else { "a terminal".into() }
}

fn session_candidates(state: &AppState, project: &str, wanted: Option<&str>) -> Vec<Candidate> {
    let Ok(rows) = crate::all_sessions(state) else { return Vec::new() };
    let live = state.states.lock().map(|s| s.clone()).unwrap_or_default();
    let in_app: std::collections::HashSet<String> = state.tasks.list().into_iter().filter_map(|t| t.session_id).collect();
    let now = jiff::Timestamp::now();
    let mut mine: Vec<&crate::stats::SessionRow> = rows.iter().filter(|r| r.provider == crate::logs::Provider::Claude && !r.saved && r.project.eq_ignore_ascii_case(project) && !in_app.contains(&r.id)).collect();
    mine.sort_by(|a, b| b.last_active.cmp(&a.last_active));
    mine.into_iter()
        .filter(|r| wanted.is_none_or(|w| r.id == w))
        .take(1)
        .map(|r| {
            let busy = live.get(&r.id).is_some_and(|s| matches!(*s, "working" | "needs_you"));
            let recent = r.last_active.parse::<jiff::Timestamp>().is_ok_and(|t| now.duration_since(t) < jiff::SignedDuration::from_secs(OPEN_WINDOW_SECS));
            let tokens = state.cache.lock().ok().and_then(|c| c.meta().get(r.id.as_str()).map(|m| m.context_tokens)).unwrap_or(0);
            Candidate { id: r.id.clone(), busy, place: place(&r.entrypoint), open_somewhere: recent, tokens }
        })
        .collect()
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

const PERMISSION_WORDS: usize = 4;

/// "allow" / "deny" and a few close phrasings, only in a short sentence.
pub fn permission_words(heard: &str) -> Option<bool> {
    let said = words(heard);
    if said.is_empty() || said.len() > PERMISSION_WORDS {
        return None;
    }
    let has = |list: &[&str]| said.iter().any(|w| list.contains(&w.as_str()));
    let negated = has(&["dont", "don", "not", "never"]);
    if has(&["deny", "reject", "decline", "refuse"]) || (negated && has(&["allow", "approve", "run"])) || said.first().is_some_and(|w| w == "no") {
        return Some(false);
    }
    (has(&["allow", "approve", "approved"]) || said.join(" ").contains("go ahead") || said.join(" ") == "run it").then_some(true)
}

/// Whether something is still waiting for the answer the open microphone is listening for.
pub fn still_asked(app: &AppHandle, permission: bool) -> bool {
    if !permission {
        return crate::smart::awaiting_answer();
    }
    app.state::<AppState>().tasks.list().iter().any(|t| t.status == Status::Waiting && !t.pending.is_empty())
}

fn decide_by_voice(state: &AppState, allow: bool) -> Option<Result<String, String>> {
    let followed = state.follow.lock().ok().and_then(|f| f.clone());
    let waiting: Vec<(workspace::Task, workspace::Pending)> = state
        .tasks
        .list()
        .into_iter()
        .filter(|t| t.status == Status::Waiting)
        .flat_map(|t| t.pending.iter().filter(|p| p.kind == "permission").map(|p| (t.clone(), p.clone())).collect::<Vec<_>>())
        .collect();
    let mine: Vec<&(workspace::Task, workspace::Pending)> = if followed.is_some() && waiting.iter().any(|(t, _)| Some(&t.project) == followed.as_ref()) { waiting.iter().filter(|(t, _)| Some(&t.project) == followed.as_ref()).collect() } else { waiting.iter().collect() };
    match mine.as_slice() {
        [] => None,
        [(task, pending)] => {
            if allow && !pending.voice_ok {
                return Some(Err(format!("That one needs a click: {}.", pending.summary.to_lowercase())));
            }
            Some(state.tasks.decide(&task.id, &pending.request_id, allow).map(|_| format!("{} in {}.", if allow { "Allowed" } else { "Denied" }, task.project)))
        }
        _ => Some(Err("More than one request is waiting, so I can't tell which you mean. Click the one you want.".into())),
    }
}

fn answer_by_voice(app: &AppHandle, heard: &str) -> Option<Result<String, String>> {
    let state = app.state::<AppState>();
    if let Some(allow) = permission_words(heard)
        && let Some(result) = decide_by_voice(&state, allow)
    {
        return Some(result);
    }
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

fn smart_context(app: &AppHandle) -> crate::smart::Ctx {
    let state = app.state::<AppState>();
    let now = jiff::Timestamp::now();
    let last_result = state.memory.lock().ok().and_then(|m| m.last(now).map(|r| (r.project.clone(), now.duration_since(r.at).as_secs() / 60)));
    let mut recent: Vec<(String, String)> = state.tasks.list().into_iter().rev().filter_map(|t| t.items.iter().find(|i| i.kind == "you").map(|i| (t.project.clone(), i.text.lines().next().unwrap_or("").to_string()))).collect();
    if let Ok(rows) = crate::all_sessions(&state) {
        let mut rows: Vec<&crate::stats::SessionRow> = rows.iter().filter(|r| !r.saved).collect();
        rows.sort_by(|a, b| b.last_active.cmp(&a.last_active));
        for r in rows.into_iter().filter(|r| r.project != crate::local::NO_PROJECT).take(40) {
            if !recent.iter().any(|(p, _)| p.eq_ignore_ascii_case(&r.project)) {
                recent.push((r.project.clone(), if r.marks.name.is_empty() { r.title.clone() } else { r.marks.name.clone() }));
            }
        }
    }
    let attached = state.pics.lock().map(|p| p.iter().map(|x| x.name.clone()).collect()).unwrap_or_default();
    crate::smart::Ctx { screen: state.voice.screen_project(), last_result, recent, attached }
}

const CHAT_WINDOW_DAYS: f32 = 14.0;
const EXCERPT_CHARS: usize = 400;

fn age_hours(stamp: &str, now: jiff::Timestamp) -> f32 {
    stamp.parse::<jiff::Timestamp>().map_or(1000.0, |t| (now.duration_since(t).as_secs_f32() / 3600.0).max(0.0))
}

fn chat_candidates(state: &AppState, project: &str) -> Vec<crate::picker::Candidate> {
    use crate::picker::{Candidate as Chat, State as Chats};
    let now = jiff::Timestamp::now();
    let last_session = state.memory.lock().ok().and_then(|m| m.last(now).map(|r| r.session.clone()));
    let tasks = state.tasks.list();
    let mut out: Vec<Chat> = tasks
        .iter()
        .filter(|t| t.project == project && !matches!(t.status, Status::Error | Status::Stopped))
        .map(|t| {
            let title = t.items.iter().find(|i| i.kind == "you").and_then(|i| i.text.lines().next()).unwrap_or("Task").chars().take(80).collect();
            let text = t.items.iter().rev().find(|i| i.kind == "agent").map(|i| i.text.chars().take(EXCERPT_CHARS).collect()).unwrap_or_default();
            let state = match t.status {
                Status::Idle => Chats::IdleInApp,
                Status::Waiting => Chats::Waiting,
                _ => Chats::Busy,
            };
            Chat { id: format!("task:{}", t.id), title, text, age_hours: age_hours(&t.started, now), state, continuity: t.session_id.is_some() && t.session_id == last_session, place: String::new() }
        })
        .collect();
    let in_app: std::collections::HashSet<String> = tasks.iter().filter_map(|t| t.session_id.clone()).collect();
    let live = state.states.lock().map(|s| s.clone()).unwrap_or_default();
    if let Ok(rows) = crate::all_sessions(state) {
        let mut mine: Vec<&crate::stats::SessionRow> = rows.iter().filter(|r| r.provider == crate::logs::Provider::Claude && !r.saved && r.project.eq_ignore_ascii_case(project) && !in_app.contains(&r.id)).collect();
        mine.sort_by(|a, b| b.last_active.cmp(&a.last_active));
        for r in mine.into_iter().take(20) {
            let age = age_hours(&r.last_active, now);
            if age > CHAT_WINDOW_DAYS * 24.0 {
                continue;
            }
            let busy = live.get(&r.id).is_some_and(|s| matches!(*s, "working" | "needs_you"));
            let chat_state = if busy { Chats::Busy } else if age < OPEN_WINDOW_SECS as f32 / 3600.0 { Chats::OpenElsewhere } else { Chats::Resumable };
            let title = if r.marks.name.is_empty() { r.title.chars().take(80).collect() } else { r.marks.name.clone() };
            out.push(Chat { id: format!("session:{}", r.id), title, text: r.last_prompt.chars().take(EXCERPT_CHARS).collect(), age_hours: age, state: chat_state, continuity: last_session.as_deref() == Some(r.id.as_str()), place: place(&r.entrypoint) });
        }
    }
    out
}

fn ago(hours: f32) -> String {
    if hours < 1.0 { "just now".into() } else if hours < 24.0 { format!("{} h ago", hours.round()) } else if hours < 48.0 { "yesterday".into() } else { format!("{} days ago", (hours / 24.0).round()) }
}

fn pick_plan(app: &AppHandle, project: &str, prompt: &str) -> Option<crate::voice::PickPlan> {
    use crate::picker::{Decision, State as Chats};
    use crate::voice::{PickOption, PickPlan};
    if asks_for_new(prompt) {
        return None;
    }
    let state = app.state::<AppState>();
    let chats = chat_candidates(&state, project);
    if chats.is_empty() {
        return None;
    }
    let title_of = |id: &str| chats.iter().find(|c| c.id == id).map(|c| c.title.clone()).unwrap_or_default();
    let ignore = crate::names::tokens(project);
    let tokens_of = |id: &str| id.strip_prefix("session:").and_then(|s| state.cache.lock().ok().and_then(|c| c.meta().get(s).map(|m| m.context_tokens))).unwrap_or(0);
    let size = |id: &str| { let t = tokens_of(id); if t > BIG_CHAT_TOKENS { format!(" · {}K tokens, every step re-reads all of it", t / 1000) } else { String::new() } };
    let option = |r: crate::picker::Ranked| {
        let how = match r.state {
            Chats::IdleInApp => "open here".to_string(),
            Chats::Waiting => "waiting for your answer".to_string(),
            Chats::OpenElsewhere => format!("open in {} (continues a copy)", if r.place.is_empty() { "another window" } else { &r.place }),
            _ => "can be continued".to_string(),
        };
        let matched = if r.matches.is_empty() { String::new() } else { format!(" · matches {}", r.matches.join(", ")) };
        PickOption { detail: format!("{} · {how}{matched}{}", ago(r.age_hours), size(&r.id)), id: r.id, label: r.title }
    };
    Some(match crate::picker::decide(prompt, &ignore, &chats) {
        // A huge chat is never continued without asking: it makes every step expensive.
        Decision::Auto { id, .. } if tokens_of(&id) > BIG_CHAT_TOKENS => {
            let ranked = crate::picker::rank(prompt, &ignore, &chats);
            PickPlan::Ask { options: ranked.into_iter().filter(|r| r.id == id).map(option).collect() }
        }
        Decision::Auto { id, why } => PickPlan::Auto { label: title_of(&id), id, why },
        Decision::New { why } => PickPlan::New { why },
        Decision::Ask { options, .. } => PickPlan::Ask { options: options.into_iter().map(option).collect() },
    })
}

pub fn callbacks(app: &AppHandle) -> Callbacks {
    let executor = app.clone();
    let announcer = app.clone();
    let refiner = app.clone();
    let answerer = app.clone();
    let picker = app.clone();
    Callbacks {
        refine: Arc::new(move |text, names| {
            if let Some(whole) = crate::intent::screen_request(text) {
                let state = refiner.state::<AppState>();
                let has_screen = state.pics.lock().is_ok_and(|p| p.iter().any(|x| x.kind == "screen"));
                if !has_screen {
                    if let Err(e) = capture_pic(&refiner, whole).and_then(|pic| add_pic(&state, pic)) {
                        return Some(Intent::Say { text: format!("I couldn't look at your screen, so I haven't done anything. {e}") });
                    }
                }
            }
            crate::smart::interpret(&refiner, text, names, &smart_context(&refiner))
        }),
        execute: Arc::new(move |intent| {
            let app = executor.clone();
            std::thread::spawn(move || {
                let result = run_intent(&app, intent);
                finish(&app, result);
            });
        }),
        announce: Arc::new(move |view| crate::speak_view(&announcer, view)),
        answer: Arc::new(move |heard| answer_by_voice(&answerer, heard)),
        pick: Arc::new(move |project, prompt| pick_plan(&picker, project, prompt)),
    }
}

#[tauri::command]
pub async fn voice_pick(app: AppHandle, id: String) -> Result<(), String> {
    let handle = app.clone();
    blocking(app, move |state| {
        let intent = state.voice.choose(&id)?;
        let result = run_intent(&handle, intent);
        let reply = result.clone().map(|_| ());
        finish(&handle, result);
        reply
    })
    .await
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

#[derive(Serialize)]
pub struct Ask {
    request_id: String,
    summary: String,
    detail: String,
    destructive: bool,
    voice_ok: bool,
    question: bool,
}

#[derive(Serialize)]
pub struct Follow {
    task: String,
    project: String,
    state: &'static str,
    line: String,
    asks: Vec<Ask>,
    reply: String,
}

const FOLLOW_LINE: usize = 110;

fn follow_of(state: &AppState) -> Option<Follow> {
    let project = state.follow.lock().ok()?.clone()?;
    let task = state.tasks.list().into_iter().rev().find(|t| t.project == project)?;
    let tail = |kind: &str| task.items.iter().rev().find(|i| i.kind == kind).map(|i| i.text.clone());
    let (label, line, reply) = match task.status {
        Status::Working => ("working", tail("tool").map(|t| t.lines().next().unwrap_or("").chars().take(FOLLOW_LINE).collect()).unwrap_or_else(|| "Working…".into()), String::new()),
        Status::Waiting => ("waiting", "Needs your OK".into(), String::new()),
        Status::Idle => ("done", "Finished".into(), tail("agent").map(|t| crate::tts::reply_excerpt(&t)).unwrap_or_default()),
        Status::Error => ("error", task.error.clone(), String::new()),
        Status::Stopped => return None,
    };
    let asks = task.pending.iter().map(|p| Ask { request_id: p.request_id.clone(), summary: p.summary.clone(), detail: p.detail.clone(), destructive: p.destructive, voice_ok: p.voice_ok, question: p.kind == "question" }).collect();
    Some(Follow { task: task.id, project, state: label, line, asks, reply })
}

/// The card only takes the keyboard while its message box is on screen, so showing it never pulls
/// typing away from the program in front.
#[tauri::command]
pub fn voice_chat(state: TauriState<'_, AppState>, project: Option<String>) {
    state.voice.set_chat(project.filter(|p| project_names(&state).contains(p)));
}

/// More projects the next chat may also read and change, chosen on the voice card.
#[tauri::command]
pub fn voice_chat_extra(state: TauriState<'_, AppState>, names: Vec<String>) {
    let known = project_names(&state);
    if let Ok(mut extra) = state.chat_extra.lock() {
        *extra = names.into_iter().filter(|n| known.contains(n)).take(4).collect();
    }
}

#[tauri::command]
pub fn voice_focusable(app: AppHandle, on: bool) {
    if let Some(overlay) = app.get_webview_window("voice") {
        let _ = overlay.set_focusable(on);
    }
}

#[tauri::command]
pub fn voice_draft(state: TauriState<'_, AppState>) -> String {
    state.draft.lock().map(|d| d.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn voice_set_draft(state: TauriState<'_, AppState>, text: String) {
    if let Ok(mut d) = state.draft.lock() {
        *d = text;
    }
}

#[tauri::command]
pub fn voice_surface(state: TauriState<'_, AppState>, on: bool) {
    state.home_box.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// Keeps the voice card and the app window from showing the same message twice: while the app's
/// Home page is in front the card steps aside (the text is in the Home box), and when the app is
/// minimized or behind another window the card comes back with the same text and files.
#[tauri::command]
pub fn voice_keep(app: AppHandle, state: TauriState<'_, AppState>, open: bool) {
    let Some(overlay) = app.get_webview_window("voice") else { return };
    let main_in_front = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) && w.is_focused().unwrap_or(false));
    let covered = main_in_front && state.home_box.load(std::sync::atomic::Ordering::Relaxed);
    let content = state.draft.lock().is_ok_and(|d| !d.trim().is_empty()) || state.pics.lock().is_ok_and(|p| !p.is_empty());
    let shown = overlay.is_visible().unwrap_or(false);
    if covered && shown && state.voice.view().phase == crate::voice::Phase::Idle {
        let _ = overlay.hide();
    } else if !main_in_front && open && content && !shown {
        crate::show_voice_overlay(&app);
    }
}

#[tauri::command]
pub fn voice_follow(app: AppHandle, state: TauriState<'_, AppState>) -> Option<Follow> {
    let main_in_front = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
    let follow = follow_of(&state);
    if let Some(overlay) = app.get_webview_window("voice") {
        match (&follow, main_in_front) {
            (Some(_), true) if overlay.is_visible().unwrap_or(false) => {
                let _ = overlay.hide();
            }
            (Some(_), false) if !overlay.is_visible().unwrap_or(true) => crate::show_voice_overlay(&app),
            _ => {}
        }
    }
    follow.filter(|_| !main_in_front)
}

/// Opens the followed chat in the app.
#[tauri::command]
pub fn voice_follow_open(app: AppHandle, state: TauriState<'_, AppState>) -> Result<(), String> {
    let follow = follow_of(&state).ok_or("Nothing is being followed.")?;
    let session = state.tasks.list().into_iter().find(|t| t.id == follow.task).and_then(|t| t.session_id).unwrap_or_default();
    request_nav(&state, Nav { page: "work".into(), project: follow.project, task: follow.task, session, ..Nav::default() });
    crate::show_main(&app);
    Ok(())
}

#[tauri::command]
pub fn voice_follow_decide(state: TauriState<'_, AppState>, request_id: String, allow: bool) -> Result<(), String> {
    let task = follow_of(&state).ok_or("Nothing is being followed.")?;
    state.tasks.decide(&task.task, &request_id, allow)?;
    state.voice.cancel_answer();
    state.tts.stop();
    Ok(())
}

#[tauri::command]
pub fn voice_follow_allow_all(state: TauriState<'_, AppState>) -> Result<(), String> {
    let task = follow_of(&state).ok_or("Nothing is being followed.")?;
    state.tasks.allow_all(&task.task)?;
    state.voice.cancel_answer();
    state.tts.stop();
    Ok(())
}

#[tauri::command]
pub fn voice_follow_clear(state: TauriState<'_, AppState>) {
    state.tts.stop();
    if let Ok(mut f) = state.follow.lock() {
        *f = None;
    }
}

pub(crate) fn project_root(state: &AppState, project: &str) -> Result<PathBuf, String> {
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
pub async fn project_reveal(app: AppHandle, project: String, path: String) -> Result<(), String> {
    blocking(app, move |state| actions::reveal_in_explorer(&crate::browse::resolve(&project_root(state, &project)?, &path)?)).await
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
pub fn voice_pause(state: TauriState<'_, AppState>) {
    state.voice.pause_hold();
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
    crate::place_voice_overlay(&app, height.clamp(100.0, 620.0));
}

#[tauri::command]
pub fn take_nav(state: TauriState<'_, AppState>) -> Option<Nav> {
    state.nav.lock().ok().and_then(|mut slot| slot.take())
}

#[tauri::command]
pub async fn workspace_projects(app: AppHandle, all: Option<bool>) -> Result<Vec<Project>, String> {
    blocking(app, move |state| {
        let hidden = state.hidden.lock().map(|h| h.clone()).unwrap_or_default();
        let groups = crate::groups::load(&state.groups_path);
        let mut latest: HashMap<String, i64> = HashMap::new();
        if let Ok(cache) = state.cache.lock() {
            for meta in cache.meta().values().filter(|m| !m.cwd.is_empty()) {
                if let Some(ts) = meta.last_ts {
                    let slot = latest.entry(logs::project_name(&meta.cwd)).or_insert(0);
                    *slot = (*slot).max(ts.as_millisecond());
                }
            }
        }
        let show_all = all == Some(true);
        Ok(known_projects(state)
            .into_iter()
            .map(|p| Project { group: if p.name == crate::local::NO_PROJECT { "chats".into() } else { crate::groups::group_of(&groups, &p.name, Path::new(&p.path)) }, last: latest.get(&p.name).copied().unwrap_or(0), hidden: crate::hidden::is_hidden(&hidden, &p.name), ..p })
            .filter(|p| show_all || !p.hidden)
            .collect())
    })
    .await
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
        folders::forget_found();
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
    folders::forget_found();
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn allow_and_deny_are_recognised_only_in_short_sentences() {
        use super::permission_words;
        for yes in ["allow", "allow once", "Allow it.", "approve", "go ahead", "yes allow it", "run it"] {
            assert_eq!(permission_words(yes), Some(true), "{yes}");
        }
        for no in ["deny", "no", "don't allow it", "reject that", "do not run it"] {
            assert_eq!(permission_words(no), Some(false), "{no}");
        }
        for other in ["yes", "please allow me to explain how the build works", "open budget tracker", ""] {
            assert_eq!(permission_words(other), None, "{other}");
        }
    }

    #[test]
    fn a_copilot_project_is_opened_not_sent_to_unless_claude_is_asked_for() {
        use crate::logs::Provider;
        assert!(super::routes_elsewhere("fix the login bug", Provider::Copilot));
        assert!(!super::routes_elsewhere("ask Claude to fix the login bug", Provider::Copilot));
        assert!(!super::routes_elsewhere("new chat fix the login bug", Provider::Copilot));
        assert!(!super::routes_elsewhere("fix the login bug", Provider::Claude));
    }

    #[test]
    fn recorded_utterances_resolve_as_expected() {
        for (n, line) in include_str!("../tests/voice_eval.jsonl").lines().filter(|l| !l.trim().is_empty()).enumerate() {
            let row: serde_json::Value = serde_json::from_str(line).unwrap();
            let projects: Vec<String> = row["projects"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect();
            let said = row["said"].as_str().unwrap();
            let heard = crate::intent::parse(said, &projects);
            let (kind, project) = match &heard {
                Intent::Run { project, .. } => ("run", Some(project.as_str())),
                Intent::Open { project } => ("open", Some(project.as_str())),
                Intent::Stop { project } => ("stop", Some(project.as_str())),
                Intent::Compare { project, .. } => ("compare", Some(project.as_str())),
                Intent::Clone { .. } => ("clone", None),
                Intent::Status => ("status", None),
                Intent::Recall { project, .. } => ("recall", project.as_deref()),
                Intent::Launch { project, .. } => ("launch", project.as_deref()),
                Intent::Explore { project, .. } => ("explore", project.as_deref()),
                Intent::Say { .. } => ("say", None),
                Intent::OpenApp { .. } => ("open_app", None),
                Intent::Confirm => ("confirm", None),
                Intent::Cancel => ("cancel", None),
                Intent::Unknown { .. } => ("unknown", None),
            };
            assert_eq!(kind, row["intent"].as_str().unwrap(), "row {}: {said}", n + 1);
            if let Some(expected) = row["project"].as_str() {
                assert_eq!(project, Some(expected), "row {}: {said}", n + 1);
            }
        }
    }

    #[test]
    fn a_spoken_task_continues_what_exists_before_starting_anything() {
        let mut idle = task(Status::Idle);
        idle.id = "t1".into();
        idle.project = "web".into();
        let mut working = task(Status::Working);
        working.id = "t2".into();
        working.project = "api".into();
        let mut waiting = task(Status::Waiting);
        waiting.id = "t3".into();
        waiting.project = "docs".into();
        let tasks = vec![idle, working, waiting];
        let old = Candidate { id: "s1".into(), busy: false, place: "VS Code".into(), open_somewhere: true, tokens: 0 };
        let busy = Candidate { id: "s2".into(), busy: true, place: "a terminal".into(), open_somewhere: false, tokens: 0 };
        assert_eq!(super::pick_session("web", &tasks, &[], "fix it", None), Target::Task("t1".into()));
        assert_eq!(super::pick_session("api", &tasks, &[], "fix it", None), Target::Queue("t2".into()));
        assert_eq!(super::pick_session("docs", &tasks, &[], "fix it", None), Target::Waiting);
        assert_eq!(super::pick_session("other", &tasks, &[old.clone()], "fix it", None), Target::Resume { session: "s1".into(), fork: true });
        assert_eq!(super::pick_session("other", &tasks, &[busy], "fix it", None), Target::Busy { place: "a terminal".into() });
        assert_eq!(super::pick_session("other", &tasks, &[], "fix it", None), Target::New);
        assert_eq!(super::pick_session("web", &tasks, &[old], "start a new chat and fix it", None), Target::New);
    }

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
        assert!(plausible_project("V2X_FE", &real, None));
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
