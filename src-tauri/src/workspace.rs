use crate::actions;
use crate::images::Image;
use crate::policy::{self, Verdict};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin};
use std::sync::{Arc, Mutex};

pub const MAX_PROMPT_CHARS: usize = 20_000;
pub const MAX_RUNNING: usize = 4;
const MAX_ITEMS: usize = 300;
const MAX_TEXT_CHARS: usize = 20_000;
const MAX_FILES: usize = 200;
const MAX_DETAIL_CHARS: usize = 1_500;
const MAX_LINE_CHARS: usize = 160;
const MAX_ERROR_CHARS: usize = 400;
const DECLINED: &str = "The user declined this action. Do not retry it; ask what to do instead.";

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Working,
    Waiting,
    Idle,
    Error,
    Stopped,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub kind: &'static str,
    pub text: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Pending {
    pub request_id: String,
    pub tool: String,
    pub summary: String,
    pub detail: String,
    pub destructive: bool,
    #[serde(skip)]
    input: Value,
}

#[derive(Serialize, Clone, Debug)]
pub struct Task {
    pub id: String,
    pub project: String,
    pub status: Status,
    pub session_id: Option<String>,
    pub items: Vec<Item>,
    pub pending: Vec<Pending>,
    pub files: Vec<String>,
    pub cost_usd: Option<f64>,
    pub error: String,
    #[serde(skip)]
    root: PathBuf,
    #[serde(skip)]
    shown_root: PathBuf,
    #[serde(skip)]
    seen: HashSet<String>,
    #[serde(skip)]
    stopped_by_user: bool,
}

#[derive(Default, Debug, PartialEq)]
pub struct Outcome {
    pub replies: Vec<String>,
    pub asked: Option<Pending>,
}

fn cap(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

fn user_line(text: &str, images: &[Image]) -> String {
    if images.is_empty() {
        return json!({ "type": "user", "message": { "role": "user", "content": text } }).to_string();
    }
    let mut content = vec![json!({ "type": "text", "text": text })];
    content.extend(images.iter().map(|i| json!({ "type": "image", "source": { "type": "base64", "media_type": i.media_type, "data": i.data } })));
    json!({ "type": "user", "message": { "role": "user", "content": content } }).to_string()
}

fn shown_text(text: &str, images: &[Image]) -> String {
    match images.len() {
        0 => cap(text, MAX_TEXT_CHARS),
        1 => format!("{}\n[1 image attached]", cap(text, MAX_TEXT_CHARS)),
        n => format!("{}\n[{n} images attached]", cap(text, MAX_TEXT_CHARS)),
    }
}

fn allow_line(request_id: &str, input: &Value) -> String {
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": { "behavior": "allow", "updatedInput": input } }
    })
    .to_string()
}

fn deny_line(request_id: &str, message: &str) -> String {
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": { "behavior": "deny", "message": message } }
    })
    .to_string()
}

fn error_line(request_id: &str, message: &str) -> String {
    json!({ "type": "control_response", "response": { "subtype": "error", "request_id": request_id, "error": message } }).to_string()
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or("")
}

fn describe_tool(name: &str, input: &Value) -> String {
    let detail = match name {
        "Bash" | "PowerShell" => input["command"].as_str().map(first_line),
        "Glob" | "Grep" => input["pattern"].as_str(),
        _ => policy::edit_target(input).or_else(|| input["path"].as_str()).or_else(|| input["url"].as_str()),
    };
    match detail {
        Some(d) => cap(&format!("{name}: {d}"), MAX_LINE_CHARS),
        None => name.to_string(),
    }
}

fn pending_for(request_id: &str, tool: &str, input: &Value) -> Pending {
    let command = matches!(tool, "Bash" | "PowerShell").then(|| input["command"].as_str()).flatten();
    let (summary, detail) = match command {
        Some(c) => ("Run a command".to_string(), c.to_string()),
        None => (format!("Use {tool}"), serde_json::to_string_pretty(input).unwrap_or_default()),
    };
    Pending {
        request_id: request_id.to_string(),
        tool: tool.to_string(),
        summary,
        detail: cap(&detail, MAX_DETAIL_CHARS),
        destructive: command.is_some_and(policy::looks_destructive),
        input: input.clone(),
    }
}

impl Task {
    pub fn new(id: String, project: String, folder: &Path) -> Result<Task, String> {
        let root = folder.canonicalize().map_err(|_| "This project's folder no longer exists.".to_string())?;
        Ok(Task {
            id,
            project,
            status: Status::Working,
            session_id: None,
            items: Vec::new(),
            pending: Vec::new(),
            files: Vec::new(),
            cost_usd: None,
            error: String::new(),
            root,
            shown_root: folder.to_path_buf(),
            seen: HashSet::new(),
            stopped_by_user: false,
        })
    }

    fn push(&mut self, kind: &'static str, text: String) {
        self.items.push(Item { kind, text });
        let over = self.items.len().saturating_sub(MAX_ITEMS);
        self.items.drain(..over);
    }

    pub fn add_user(&mut self, text: &str, images: &[Image]) -> String {
        self.push("you", shown_text(text, images));
        self.status = Status::Working;
        user_line(text, images)
    }

    pub fn folder(&self) -> &Path {
        &self.shown_root
    }

    fn note_change(&mut self, tool: &str, input: &Value) {
        if !matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit") {
            return;
        }
        let Some(path) = policy::edit_target(input) else { return };
        let shown = Path::new(path).strip_prefix(&self.shown_root).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| path.to_string());
        if !self.files.contains(&shown) && self.files.len() < MAX_FILES {
            self.files.push(shown);
        }
    }

    pub fn apply_line(&mut self, line: &str) -> Outcome {
        let mut out = Outcome::default();
        let Ok(v) = serde_json::from_str::<Value>(line) else { return out };
        match v["type"].as_str() {
            Some("system") if v["subtype"] == "init" => {
                if let Some(id) = v["session_id"].as_str() {
                    self.session_id = Some(id.to_string());
                }
            }
            Some("assistant") => self.apply_assistant(&v),
            Some("control_request") => self.apply_control(&v, &mut out),
            Some("control_cancel_request") => {
                if let Some(id) = v["request_id"].as_str() {
                    self.pending.retain(|p| p.request_id != id);
                    self.resume_if_clear();
                }
            }
            Some("result") => self.apply_result(&v),
            _ => {}
        }
        out
    }

    fn apply_assistant(&mut self, v: &Value) {
        let message_id = v["message"]["id"].as_str().unwrap_or("");
        for block in v["message"]["content"].as_array().into_iter().flatten() {
            match block["type"].as_str() {
                Some("text") => {
                    let Some(text) = block["text"].as_str().filter(|t| !t.trim().is_empty()) else { continue };
                    if self.seen.insert(format!("{message_id}:{text}")) {
                        self.push("agent", cap(text, MAX_TEXT_CHARS));
                    }
                }
                Some("tool_use") => {
                    let id = block["id"].as_str().unwrap_or("");
                    if !id.is_empty() && self.seen.insert(id.to_string()) {
                        let name = block["name"].as_str().unwrap_or("tool");
                        self.push("tool", describe_tool(name, &block["input"]));
                    }
                }
                _ => {}
            }
        }
    }

    fn apply_control(&mut self, v: &Value, out: &mut Outcome) {
        let Some(request_id) = v["request_id"].as_str() else { return };
        let request = &v["request"];
        if request["subtype"] != "can_use_tool" {
            out.replies.push(error_line(request_id, "Unsupported request."));
            return;
        }
        let tool = request["tool_name"].as_str().unwrap_or("");
        let input = &request["input"];
        match policy::decide(tool, input, &self.root) {
            Verdict::Allow => {
                self.note_change(tool, input);
                out.replies.push(allow_line(request_id, input));
            }
            Verdict::Refuse(reason) => out.replies.push(deny_line(request_id, reason)),
            Verdict::Ask => {
                let pending = pending_for(request_id, tool, input);
                self.pending.push(pending.clone());
                self.status = Status::Waiting;
                out.asked = Some(pending);
            }
        }
    }

    fn apply_result(&mut self, v: &Value) {
        if let Some(id) = v["session_id"].as_str() {
            self.session_id = Some(id.to_string());
        }
        self.cost_usd = v["total_cost_usd"].as_f64().or(self.cost_usd);
        self.pending.clear();
        if v["is_error"] == true {
            self.status = Status::Error;
            self.error = cap(v["result"].as_str().unwrap_or("Claude Code reported an error."), MAX_ERROR_CHARS);
        } else {
            self.status = Status::Idle;
        }
    }

    fn resume_if_clear(&mut self) {
        if self.pending.is_empty() && self.status == Status::Waiting {
            self.status = Status::Working;
        }
    }

    pub fn decide(&mut self, request_id: &str, allow: bool) -> Result<String, String> {
        let at = self.pending.iter().position(|p| p.request_id == request_id).ok_or("That request is no longer waiting.")?;
        let pending = self.pending.remove(at);
        self.resume_if_clear();
        if !allow {
            return Ok(deny_line(request_id, DECLINED));
        }
        self.note_change(&pending.tool, &pending.input);
        Ok(allow_line(request_id, &pending.input))
    }

    pub fn finish(&mut self, stderr: &str) {
        self.pending.clear();
        if self.stopped_by_user || self.status == Status::Idle {
            self.status = Status::Stopped;
            return;
        }
        self.status = Status::Error;
        if self.error.is_empty() {
            let tail: Vec<char> = stderr.trim().chars().collect();
            let start = tail.len().saturating_sub(MAX_ERROR_CHARS);
            let text: String = tail[start..].iter().collect();
            self.error = if text.is_empty() { "Claude Code ended without a result.".into() } else { text };
        }
    }
}

struct Entry {
    task: Task,
    pid: u32,
    stdin: Arc<Mutex<ChildStdin>>,
}

#[derive(Default)]
struct Inner {
    next: u64,
    entries: HashMap<String, Entry>,
}

pub type OnAsk = Arc<dyn Fn(&str, &Pending) + Send + Sync>;

#[derive(Default, Clone)]
pub struct Tasks(Arc<Mutex<Inner>>);

fn write_line(stdin: &Mutex<ChildStdin>, line: &str) -> Result<(), String> {
    let mut stdin = stdin.lock().map_err(|e| e.to_string())?;
    stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).map_err(|e| format!("Claude Code is no longer listening: {e}"))
}

impl Tasks {
    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Entry) -> T) -> Result<T, String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        inner.entries.get_mut(id).map(f).ok_or_else(|| "Unknown task.".to_string())
    }

    pub fn list(&self) -> Vec<Task> {
        let Ok(inner) = self.0.lock() else { return Vec::new() };
        let mut tasks: Vec<(&str, Task)> = inner.entries.iter().map(|(id, e)| (id.as_str(), e.task.clone())).collect();
        tasks.sort_by_key(|(id, _)| id[1..].parse::<u64>().unwrap_or(0));
        tasks.into_iter().map(|(_, t)| t).collect()
    }

    pub fn start(&self, project: &str, folder: &Path, resume: Option<&str>, prompt: &str, images: &[Image], on_ask: OnAsk) -> Result<String, String> {
        let prompt = prompt.trim();
        if prompt.is_empty() || prompt.chars().count() > MAX_PROMPT_CHARS {
            return Err("The task must be between 1 and 20,000 characters.".into());
        }
        let id = {
            let mut inner = self.0.lock().map_err(|e| e.to_string())?;
            let live = inner.entries.values().filter(|e| matches!(e.task.status, Status::Working | Status::Waiting | Status::Idle)).count();
            if live >= MAX_RUNNING {
                return Err(format!("{MAX_RUNNING} tasks are already open. Stop or dismiss one first."));
            }
            inner.next += 1;
            format!("t{}", inner.next)
        };
        let mut task = Task::new(id.clone(), project.to_string(), folder)?;
        let first = task.add_user(prompt, images);
        let mut child = actions::spawn_claude_task(folder, resume)?;
        let pid = child.id();
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = child.kill();
            return Err("Couldn't connect to Claude Code.".into());
        };
        let stdin = Arc::new(Mutex::new(stdin));
        if let Err(e) = write_line(&stdin, &first) {
            let _ = child.kill();
            return Err(e);
        }
        self.0.lock().map_err(|e| e.to_string())?.entries.insert(id.clone(), Entry { task, pid, stdin: stdin.clone() });
        self.watch(id.clone(), child, stdout, stderr, stdin, on_ask);
        Ok(id)
    }

    fn watch(&self, id: String, mut child: Child, stdout: impl Read + Send + 'static, mut stderr: impl Read + Send + 'static, stdin: Arc<Mutex<ChildStdin>>, on_ask: OnAsk) {
        let tasks = self.clone();
        let errors = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Ok((outcome, project)) = tasks.with(&id, |e| (e.task.apply_line(&line), e.task.project.clone())) else { break };
                for reply in &outcome.replies {
                    let _ = write_line(&stdin, reply);
                }
                if let Some(pending) = &outcome.asked {
                    on_ask(&project, pending);
                }
            }
            let _ = child.wait();
            let stderr = errors.join().unwrap_or_default();
            let _ = tasks.with(&id, |e| e.task.finish(&stderr));
        });
    }

    pub fn send(&self, id: &str, message: &str, images: &[Image]) -> Result<(), String> {
        let message = message.trim();
        if message.is_empty() || message.chars().count() > MAX_PROMPT_CHARS {
            return Err("The message must be between 1 and 20,000 characters.".into());
        }
        let (line, stdin) = self.with(id, |e| {
            if e.task.status != Status::Idle {
                return Err("Claude is still working on the last message.".to_string());
            }
            Ok((e.task.add_user(message, images), e.stdin.clone()))
        })??;
        write_line(&stdin, &line)
    }

    pub fn decide(&self, id: &str, request_id: &str, allow: bool) -> Result<(), String> {
        let (line, stdin) = self.with(id, |e| e.task.decide(request_id, allow).map(|l| (l, e.stdin.clone())))??;
        write_line(&stdin, &line)
    }

    pub fn reply_text(&self, id: &str) -> Result<Option<String>, String> {
        self.with(id, |e| e.task.items.iter().rev().find(|i| i.kind == "agent").map(|i| i.text.clone()))
    }

    pub fn folder(&self, id: &str) -> Result<PathBuf, String> {
        self.with(id, |e| e.task.folder().to_path_buf())
    }

    pub fn stop(&self, id: &str) -> Result<(), String> {
        let pid = self.with(id, |e| {
            e.task.stopped_by_user = true;
            e.pid
        })?;
        actions::kill_tree(pid)
    }

    pub fn dismiss(&self, id: &str) -> Result<(), String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        match inner.entries.get(id).map(|e| e.task.status) {
            Some(Status::Error | Status::Stopped) => {
                inner.entries.remove(id);
                Ok(())
            }
            Some(_) => Err("Stop this task before dismissing it.".into()),
            None => Err("Unknown task.".into()),
        }
    }

    pub fn stop_all(&self) {
        let pids: Vec<u32> = self.0.lock().map(|i| i.entries.values().filter(|e| !matches!(e.task.status, Status::Error | Status::Stopped)).map(|e| e.pid).collect()).unwrap_or_default();
        for pid in pids {
            let _ = actions::kill_tree(pid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-workspace-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        dir
    }

    fn task(dir: &Path) -> Task {
        Task::new("t1".into(), "demo".into(), dir).unwrap()
    }

    fn request(id: &str, tool: &str, input: Value) -> String {
        json!({ "type": "control_request", "request_id": id, "request": { "subtype": "can_use_tool", "tool_name": tool, "input": input } }).to_string()
    }

    fn behavior(line: &str) -> String {
        let v: Value = serde_json::from_str(line).unwrap();
        v["response"]["response"]["behavior"].as_str().unwrap_or("").to_string()
    }

    #[test]
    fn init_records_the_session_id() {
        let dir = sandbox("init");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"abc"}"#);
        assert_eq!(t.session_id.as_deref(), Some("abc"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn streamed_text_and_tools_are_listed_once() {
        let dir = sandbox("items");
        let mut t = task(&dir);
        let text = r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"Reading it."}]}}"#;
        let tool = r#"{"type":"assistant","message":{"id":"m2","content":[{"type":"tool_use","id":"u1","name":"Bash","input":{"command":"ls -la\nmore"}}]}}"#;
        for line in [text, text, tool, tool] {
            t.apply_line(line);
        }
        assert_eq!(t.items, vec![Item { kind: "agent", text: "Reading it.".into() }, Item { kind: "tool", text: "Bash: ls -la".into() }]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn project_edits_are_allowed_without_asking_and_listed() {
        let dir = sandbox("allow");
        let mut t = task(&dir);
        let path = dir.join("src").join("a.rs").to_string_lossy().into_owned();
        let out = t.apply_line(&request("r1", "Write", json!({ "file_path": path, "content": "x" })));
        assert_eq!(out.replies.len(), 1);
        assert_eq!(behavior(&out.replies[0]), "allow");
        assert!(out.asked.is_none());
        assert_eq!(t.status, Status::Working);
        assert_eq!(t.files, vec![format!("src{}a.rs", std::path::MAIN_SEPARATOR)]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn commands_wait_for_the_user_and_flag_deletion() {
        let dir = sandbox("ask");
        let mut t = task(&dir);
        let out = t.apply_line(&request("r2", "Bash", json!({ "command": "rm -rf build" })));
        assert!(out.replies.is_empty());
        let asked = out.asked.expect("asked");
        assert_eq!((asked.summary.as_str(), asked.detail.as_str(), asked.destructive), ("Run a command", "rm -rf build", true));
        assert_eq!(t.status, Status::Waiting);
        assert_eq!(t.pending.len(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn approving_sends_the_original_input_back() {
        let dir = sandbox("approve");
        let mut t = task(&dir);
        t.apply_line(&request("r3", "Bash", json!({ "command": "npm test" })));
        let line = t.decide("r3", true).unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["response"]["request_id"], "r3");
        assert_eq!(v["response"]["response"]["behavior"], "allow");
        assert_eq!(v["response"]["response"]["updatedInput"]["command"], "npm test");
        assert_eq!(t.status, Status::Working);
        assert!(t.pending.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn declining_denies_and_cannot_be_repeated() {
        let dir = sandbox("decline");
        let mut t = task(&dir);
        t.apply_line(&request("r4", "Bash", json!({ "command": "rm x" })));
        assert_eq!(behavior(&t.decide("r4", false).unwrap()), "deny");
        assert!(t.decide("r4", true).is_err());
        assert!(t.decide("unknown", true).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn approving_an_outside_edit_lists_the_file() {
        let dir = sandbox("outside");
        let mut t = task(&dir);
        let other = dir.parent().unwrap().join("jharoka-elsewhere.txt").to_string_lossy().into_owned();
        let out = t.apply_line(&request("r5", "Write", json!({ "file_path": other })));
        assert!(out.asked.is_some());
        assert!(t.files.is_empty());
        t.decide("r5", true).unwrap();
        assert_eq!(t.files, vec![other]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn questions_are_refused_and_unknown_requests_get_an_error() {
        let dir = sandbox("refuse");
        let mut t = task(&dir);
        let out = t.apply_line(&request("r6", "AskUserQuestion", json!({})));
        assert_eq!(behavior(&out.replies[0]), "deny");
        assert!(out.asked.is_none());
        let other = json!({ "type": "control_request", "request_id": "r7", "request": { "subtype": "hook_callback" } }).to_string();
        let out = t.apply_line(&other);
        let v: Value = serde_json::from_str(&out.replies[0]).unwrap();
        assert_eq!(v["response"]["subtype"], "error");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_cancelled_request_stops_waiting() {
        let dir = sandbox("cancel");
        let mut t = task(&dir);
        t.apply_line(&request("r8", "Bash", json!({ "command": "ls" })));
        t.apply_line(r#"{"type":"control_cancel_request","request_id":"r8"}"#);
        assert!(t.pending.is_empty());
        assert_eq!(t.status, Status::Working);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_result_makes_the_task_idle_with_its_cost() {
        let dir = sandbox("result");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"session_id":"s1","total_cost_usd":0.25}"#);
        assert_eq!((t.status, t.cost_usd, t.session_id.as_deref()), (Status::Idle, Some(0.25), Some("s1")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_error_result_keeps_its_message() {
        let dir = sandbox("error");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"result","is_error":true,"result":"Credit balance is too low"}"#);
        assert_eq!((t.status, t.error.as_str()), (Status::Error, "Credit balance is too low"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sending_a_message_starts_work_again() {
        let dir = sandbox("send");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"result","is_error":false}"#);
        let line = t.add_user("and now the tests", &[]);
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["message"]["content"], "and now the tests");
        assert_eq!(t.status, Status::Working);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ending_mid_task_is_an_error_and_after_a_result_is_a_stop() {
        let dir = sandbox("finish");
        let mut crashed = task(&dir);
        crashed.finish("boom");
        assert_eq!((crashed.status, crashed.error.as_str()), (Status::Error, "boom"));
        let mut quiet = task(&dir);
        quiet.apply_line(r#"{"type":"result","is_error":false}"#);
        quiet.finish("");
        assert_eq!(quiet.status, Status::Stopped);
        let mut stopped = task(&dir);
        stopped.stopped_by_user = true;
        stopped.finish("killed");
        assert_eq!((stopped.status, stopped.error.as_str()), (Status::Stopped, ""));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn images_travel_as_base64_blocks_and_show_as_a_note() {
        let dir = sandbox("images");
        let mut t = task(&dir);
        let image = Image { media_type: "image/png", data: "AAAA".into() };
        let line = t.add_user("what is this", &[image.clone(), image]);
        let v: Value = serde_json::from_str(&line).unwrap();
        let blocks = v["message"]["content"].as_array().unwrap();
        assert_eq!(blocks.len(), 3);
        assert_eq!((blocks[0]["type"].as_str(), blocks[0]["text"].as_str()), (Some("text"), Some("what is this")));
        assert_eq!(blocks[1]["source"]["media_type"], "image/png");
        assert_eq!(blocks[1]["source"]["data"], "AAAA");
        assert_eq!(t.items.last().unwrap().text, "what is this\n[2 images attached]");
        assert_eq!(t.folder(), dir.as_path());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn garbage_lines_change_nothing() {
        let dir = sandbox("garbage");
        let mut t = task(&dir);
        for line in ["", "not json", "{}", r#"{"type":"unknown"}"#, r#"{"type":"control_request"}"#] {
            assert_eq!(t.apply_line(line), Outcome::default());
        }
        assert_eq!((t.items.len(), t.status), (0, Status::Working));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_transcript_keeps_only_the_latest_items() {
        let dir = sandbox("cap");
        let mut t = task(&dir);
        for i in 0..(MAX_ITEMS + 20) {
            t.push("agent", i.to_string());
        }
        assert_eq!(t.items.len(), MAX_ITEMS);
        assert_eq!(t.items.last().unwrap().text, (MAX_ITEMS + 19).to_string());
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn wait_for(tasks: &Tasks, want: impl Fn(&Task) -> bool) -> Task {
        for _ in 0..240 {
            if let Some(t) = tasks.list().into_iter().find(|t| want(t)) {
                return t;
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        panic!("timed out; state: {:?}", tasks.list());
    }

    #[test]
    #[ignore = "starts the real Claude Code and spends a few cents; run with JHAROKA_REAL_TASK=1 ANTHROPIC_MODEL=haiku"]
    fn real_claude_edits_freely_asks_for_commands_and_takes_a_follow_up() {
        if std::env::var_os("JHAROKA_REAL_TASK").is_none() {
            return;
        }
        let dir = sandbox("real");
        let tasks = Tasks::default();
        let asked = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = asked.clone();
        let on_ask: OnAsk = Arc::new(move |_, p| seen.lock().unwrap().push(p.detail.clone()));
        let prompt = "Create a file named made.txt containing the word ok, then run exactly this shell command: node -e \"require('fs').writeFileSync('ran.txt', '1')\" and tell me when it is done.";
        let id = tasks.start("demo", &dir, None, prompt, &[], on_ask).unwrap();

        let waiting = wait_for(&tasks, |t| t.status == Status::Waiting || t.status == Status::Idle);
        assert_eq!(waiting.status, Status::Waiting, "a command must wait for the user: {waiting:?}");
        assert_eq!(std::fs::read_to_string(dir.join("made.txt")).unwrap().trim(), "ok");
        let request = waiting.pending[0].request_id.clone();
        tasks.decide(&id, &request, true).unwrap();

        let idle = wait_for(&tasks, |t| t.status == Status::Idle);
        assert!(idle.files.iter().any(|f| f.ends_with("made.txt")));
        assert!(!asked.lock().unwrap().is_empty());
        assert!(dir.join("ran.txt").exists());

        tasks.send(&id, "Say the single word pong.", &[]).unwrap();
        let again = wait_for(&tasks, |t| t.status == Status::Idle && t.items.iter().any(|i| i.kind == "you" && i.text.contains("pong")));
        assert!(again.items.iter().any(|i| i.kind == "agent" && i.text.to_lowercase().contains("pong")));

        tasks.stop(&id).unwrap();
        wait_for(&tasks, |t| t.status == Status::Stopped);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
