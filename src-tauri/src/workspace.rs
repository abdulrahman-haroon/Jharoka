use crate::acp;
use crate::codex_task;
use crate::packs;
use crate::actions;
use crate::images::Image;
use crate::policy::{self, Verdict};
use jiff::Timestamp;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::{Arc, Mutex};

pub const MAX_RUNNING: usize = 4;
const MAX_QUEUED: usize = 5;
const MAX_QUEUED_BYTES: usize = 64 * 1024 * 1024;
const MAX_ITEMS: usize = 300;
const MAX_TEXT_CHARS: usize = 20_000;
const MAX_FILES: usize = 200;
const MAX_DETAIL_CHARS: usize = 1_500;
const MAX_LINE_CHARS: usize = 160;
const MAX_ERROR_CHARS: usize = 400;
const MAX_QUESTIONS: usize = 4;
const MAX_OPTIONS: usize = 8;
const MAX_ANSWER_CHARS: usize = 500;
const MAX_COMMANDS: usize = 400;
const MAX_TODOS: usize = 50;
const MAX_LISTED: usize = 60;
const HIDDEN_BLOCKS: [&str; 4] = ["thinking", "redacted_thinking", "tool_result", "citations"];
const REVIEW_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);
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

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Item {
    pub kind: &'static str,
    pub text: String,
    pub note: String,
    pub input: String,
    pub output: String,
    #[serde(skip)]
    pub id: String,
}

pub(crate) const MAX_CALL_CHARS: usize = 1500;
const WITH_OUTPUT: [&str; 4] = ["Bash", "PowerShell", "Grep", "Glob"];

pub(crate) fn tool_item(name: &str, input: &Value, id: &str) -> Item {
    let shell = matches!(name, "Bash" | "PowerShell");
    let of = |key: &str| if shell { cap(input[key].as_str().unwrap_or("").trim(), MAX_CALL_CHARS) } else { String::new() };
    let id = if WITH_OUTPUT.contains(&name) { id.to_string() } else { String::new() };
    Item { kind: "tool", text: describe_tool(name, input), note: of("description"), input: of("command"), output: String::new(), id }
}

pub(crate) fn tool_results(line: &Value) -> impl Iterator<Item = (&str, String)> {
    line["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result").filter_map(|b| {
        let text = match b["content"].as_str() {
            Some(t) => t.to_string(),
            None => b["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n"),
        };
        Some((b["tool_use_id"].as_str()?, cap(text.trim_end(), MAX_CALL_CHARS)))
    })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct QuestionOption {
    pub label: String,
    pub description: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Question {
    pub question: String,
    pub header: String,
    pub multi_select: bool,
    pub options: Vec<QuestionOption>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Todo {
    pub content: String,
    pub status: String,
    pub active_form: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct McpServer {
    pub name: String,
    pub status: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Details {
    pub version: String,
    pub permission_mode: String,
    pub output_style: String,
    pub plugins: Vec<String>,
    pub mcp: Vec<McpServer>,
    pub agents: Vec<String>,
    pub tools: usize,
    pub skills: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Pending {
    pub request_id: String,
    pub tool: String,
    pub summary: String,
    pub detail: String,
    pub destructive: bool,
    pub outside: bool,
    pub voice_ok: bool,
    pub kind: &'static str,
    pub questions: Vec<Question>,
    #[serde(skip)]
    input: Value,
}

#[derive(Serialize, Debug)]
pub struct Ask {
    pub task: String,
    pub project: String,
    #[serde(flatten)]
    pub request: Pending,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Queued {
    pub text: String,
    pub files: Vec<String>,
    #[serde(skip)]
    body: String,
    #[serde(skip)]
    images: Vec<Image>,
}

impl Queued {
    pub fn plain(text: &str) -> Queued {
        Queued { text: text.to_string(), files: Vec::new(), body: text.to_string(), images: Vec::new() }
    }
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
    pub started: String,
    pub model: String,
    pub commands: Vec<String>,
    pub help: std::collections::BTreeMap<String, String>,
    pub todos: Vec<Todo>,
    pub details: Details,
    pub context_tokens: u64,
    pub context_pct: Option<u8>,
    pub cache_until: i64,
    #[serde(skip)]
    cache_ttl: i64,
    #[serde(skip)]
    root: PathBuf,
    pub refs: Vec<String>,
    #[serde(skip)]
    ref_roots: Vec<PathBuf>,
    #[serde(skip)]
    shown_root: PathBuf,
    #[serde(skip)]
    seen: HashSet<String>,
    #[serde(skip)]
    stopped_by_user: bool,
    #[serde(skip)]
    interrupting: bool,
    pub allow_all: bool,
    pub local: bool,
    pub remote: bool,
    #[serde(skip)]
    pub agents_running: bool,
    pub effort: String,
    pub worktree: Option<crate::isolation::Worktree>,
    pub lean: bool,
    pub agent: &'static str,
    pub resumed: Option<String>,
    pub queued: Vec<Queued>,
    pub compacted: bool,
    pub workflow: Option<packs::View>,
    pub turns: Vec<packs::usage::Turn>,
    pub advice: Vec<&'static str>,
    #[serde(skip)]
    tools_seen: usize,
    #[serde(skip)]
    run: Option<packs::Run>,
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
    content.extend(images.iter().map(|i| json!({ "type": if i.media_type == "application/pdf" { "document" } else { "image" }, "source": { "type": "base64", "media_type": i.media_type, "data": i.data } })));
    json!({ "type": "user", "message": { "role": "user", "content": content } }).to_string()
}

/// The message as the chat shows it: attached text files appear as their name, not their contents.
fn shown_text(text: &str, images: &[Image]) -> String {
    let (mut out, mut rest) = (String::new(), text);
    while let Some(i) = rest.find(FILE_OPEN) {
        out.push_str(&rest[..i]);
        let after = &rest[i + FILE_OPEN.len()..];
        let (Some(q), Some(end)) = (after.find("\">"), after.find(FILE_CLOSE)) else { break };
        if q > 0 {
            out.push_str(&format!("[file: {}]", &after[..q]));
        }
        rest = &after[end + FILE_CLOSE.len()..];
    }
    out.push_str(rest);
    let out = out.trim_end().to_string();
    match images.iter().filter(|i| i.media_type.starts_with("image/")).count() {
        0 => out,
        1 => format!("{out}\n[1 image attached]"),
        n => format!("{out}\n[{n} images attached]"),
    }
}

pub struct Touched {
    pub project: String,
    pub folder: PathBuf,
    pub files: Vec<String>,
    pub refs: Vec<String>,
    pub isolated: bool,
    pub session: Option<String>,
}

const REMOTE_REQUEST: &str = "jharoka-remote";
pub const FILE_OPEN: &str = "<attached_file name=\"";
pub const FILE_CLOSE: &str = "</attached_file>";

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

pub(crate) const APPROVAL_COMMANDS: [&str; 5] = ["allow-all", "permissions", "autopilot", "sandbox", "reset-allowed-tools"];

fn listable(name: &str) -> bool {
    !name.is_empty() && name.len() <= 120 && !name.starts_with("__") && !APPROVAL_COMMANDS.contains(&name) && !["agents", "heapdump", "config", "auto-mode-setup", "workflow-launch-exec"].contains(&name)
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or("")
}

pub(crate) fn describe_tool(name: &str, input: &Value) -> String {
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

fn parse_questions(input: &Value) -> Vec<Question> {
    let text = |v: &Value, max: usize| cap(v.as_str().unwrap_or("").trim(), max);
    input["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_QUESTIONS)
        .map(|q| Question {
            question: text(&q["question"], 400),
            header: text(&q["header"], 40),
            multi_select: q["multiSelect"] == true,
            options: q["options"].as_array().into_iter().flatten().take(MAX_OPTIONS).map(|o| QuestionOption { label: text(&o["label"], 120), description: text(&o["description"], 300) }).collect(),
        })
        .filter(|q| !q.question.is_empty())
        .collect()
}

fn question_for(request_id: &str, input: &Value) -> Pending {
    let questions = parse_questions(input);
    let detail = questions.first().map(|q| q.question.clone()).unwrap_or_default();
    Pending { request_id: request_id.to_string(), tool: "AskUserQuestion".into(), summary: "Claude has a question".into(), detail, destructive: false, outside: false, voice_ok: false, kind: "question", questions, input: input.clone() }
}

fn stops_allow_all(p: &Pending) -> bool {
    p.tool.starts_with("mcp__higgsfield__") || p.destructive && p.input["command"].as_str().is_none_or(policy::blocks_allow_all)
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
        outside: false,
        voice_ok: command.is_some_and(policy::safe_for_voice),
        kind: "permission",
        questions: Vec::new(),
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
            started: jiff::Timestamp::now().to_string(),
            model: String::new(),
            commands: Vec::new(),
            help: Default::default(),
            todos: Vec::new(),
            details: Details::default(),
            context_tokens: 0,
            context_pct: None,
            cache_until: 0,
            cache_ttl: 0,
            root,
            refs: Vec::new(),
            ref_roots: Vec::new(),
            shown_root: folder.to_path_buf(),
            seen: HashSet::new(),
            stopped_by_user: false,
            interrupting: false,
            allow_all: false,
            local: false,
            remote: false,
            agents_running: false,
            effort: String::new(),
            worktree: None,
            lean: false,
            agent: "claude",
            resumed: None,
            queued: Vec::new(),
            compacted: false,
            workflow: None,
            turns: Vec::new(),
            advice: Vec::new(),
            tools_seen: 0,
            run: None,
        })
    }

    fn push(&mut self, kind: &'static str, text: String) {
        self.add(Item { kind, text, ..Default::default() });
    }

    fn add(&mut self, item: Item) {
        self.items.push(item);
        let over = self.items.len().saturating_sub(MAX_ITEMS);
        self.items.drain(..over);
    }

    pub fn add_user(&mut self, text: &str, images: &[Image]) -> String {
        self.push("you", shown_text(text, images));
        self.status = Status::Working;
        let Some(run) = self.run.as_mut() else { return user_line(text, images) };
        let sent = run.message(&self.shown_root, text);
        self.workflow = Some(run.view.clone());
        user_line(&sent, images)
    }

    fn announce(&mut self) {
        let Some(view) = &self.workflow else { return };
        let skills = if view.skills.is_empty() { String::new() } else { format!(" Skills: {}.", view.skills.join(", ")) };
        let tools = if view.tools.is_empty() { String::new() } else { format!(" Tools: {}.", view.tools.join(", ")) };
        let note = format!("Studio setup is on ({} task).{skills}{tools}", view.size);
        self.push("note", note);
    }

    fn apply_gate(&mut self, run: packs::Run, verdict: packs::Verdict) -> Option<String> {
        if self.status != Status::Working {
            return None;
        }
        self.workflow = Some(run.view.clone());
        self.run = Some(run);
        self.status = Status::Idle;
        if matches!(verdict, packs::Verdict::Retry(_) | packs::Verdict::Failed) {
            if let Some(turn) = self.turns.last_mut() {
                turn.checks_failed = true;
            }
            self.advice = packs::usage::advice(&self.turns, self.context_pct);
        }
        match verdict {
            packs::Verdict::Unchanged => None,
            packs::Verdict::Passed(_) => {
                self.push("note", "Checks passed.".into());
                None
            }
            packs::Verdict::Retry(message) => {
                self.push("note", format!("Checks failed. Asking {} to fix it.", agent_name(self.agent)));
                self.status = Status::Working;
                Some(user_line(&message, &[]))
            }
            packs::Verdict::Failed => {
                let left = self.workflow.as_ref().map(|w| w.results.join("\n")).unwrap_or_default();
                self.push("note", format!("Checks still fail after two tries:\n{left}"));
                None
            }
        }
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
            Some("system") if v["subtype"] == "init" => self.apply_init(&v),
            Some("system") if v["subtype"] == "context" => self.apply_context(&v),
            Some("system") if v["subtype"] == "background_tasks_changed" => {
                self.agents_running = v["tasks"].as_array().into_iter().flatten().any(|t| t["task_type"].as_str().is_some_and(|k| ["agent", "workflow", "teammate"].iter().any(|a| k.contains(a))));
            }
            Some("system") if v["subtype"] == "bridge_state" => self.remote = v["state"] == "connected",
            Some("assistant") => {
                self.apply_usage(&v);
                self.apply_assistant(&v);
            }
            Some("user") => {
                for (id, output) in tool_results(&v) {
                    if let Some(item) = self.items.iter_mut().rev().find(|i| !i.id.is_empty() && i.id == id) {
                        item.output = output;
                    }
                }
            }
            Some("control_response") => {
                if v["response"]["request_id"] == REMOTE_REQUEST && v["response"]["subtype"] == "error" {
                    let why = cap(v["response"]["error"].as_str().unwrap_or("Claude Code refused."), MAX_ERROR_CHARS);
                    self.push("note", format!("Remote Control could not start: {why}"));
                }
                self.apply_commands(&v["response"]["response"]["commands"]);
                if let Some(model) = v["response"]["response"]["model"].as_str() {
                    self.model = cap(model, 80);
                }
            }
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

    fn apply_context(&mut self, v: &Value) {
        if let (Some(used), Some(size)) = (v["used"].as_u64(), v["size"].as_u64().filter(|s| *s > 0)) {
            self.context_tokens = used;
            self.context_pct = Some(((used as f64 / size as f64) * 100.0).round().min(100.0) as u8);
        }
    }

    fn apply_commands(&mut self, list: &Value) {
        let mut names = Vec::new();
        for command in list.as_array().into_iter().flatten() {
            let Some(name) = command["name"].as_str().filter(|n| listable(n)) else { continue };
            let about = [&command["description"], &command["argumentHint"], &command["input"]["hint"]].iter().find_map(|v| v.as_str().filter(|t| !t.is_empty())).unwrap_or("");
            if self.help.len() < MAX_COMMANDS && !about.is_empty() {
                self.help.insert(name.to_string(), cap(first_line(about), 160));
            }
            names.push(name.to_string());
        }
        names.sort();
        names.dedup();
        names.truncate(MAX_COMMANDS);
        if !names.is_empty() {
            self.commands = names;
        }
    }

    fn apply_init(&mut self, v: &Value) {
        if self.status == Status::Idle {
            self.status = Status::Working;
            if self.remote {
                self.push("note", "Sent from your phone.".into());
            }
        }
        if let Some(id) = v["session_id"].as_str() {
            self.session_id = Some(id.to_string());
        }
        if let Some(model) = v["model"].as_str() {
            self.model = cap(model, 80);
        }
        let mut names: Vec<String> = ["slash_commands", "skills"].iter().flat_map(|k| v[*k].as_array().into_iter().flatten()).filter_map(|n| n.as_str()).filter(|n| listable(n)).map(String::from).collect();
        names.sort();
        names.dedup();
        names.truncate(MAX_COMMANDS);
        if !names.is_empty() {
            self.commands = names;
        }
        let words = |key: &str, field: &str| -> Vec<String> {
            v[key].as_array().into_iter().flatten().filter_map(|x| x.as_str().or_else(|| x[field].as_str())).map(|n| cap(n, 120)).take(MAX_LISTED).collect()
        };
        self.details = Details {
            version: cap(v["claude_code_version"].as_str().unwrap_or(""), 40),
            permission_mode: cap(v["permissionMode"].as_str().unwrap_or(""), 40),
            output_style: cap(v["output_style"].as_str().unwrap_or(""), 60),
            plugins: words("plugins", "name"),
            mcp: v["mcp_servers"].as_array().into_iter().flatten().take(MAX_LISTED).map(|m| McpServer { name: cap(m["name"].as_str().unwrap_or(""), 120), status: cap(m["status"].as_str().unwrap_or(""), 40) }).filter(|m| !m.name.is_empty()).collect(),
            agents: words("agents", "name"),
            tools: v["tools"].as_array().map_or(0, Vec::len),
            skills: v["skills"].as_array().map_or(0, Vec::len),
        };
    }

    fn apply_usage(&mut self, v: &Value) {
        if !v["parent_tool_use_id"].is_null() {
            return;
        }
        let usage = &v["message"]["usage"];
        let used: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| usage[*k].as_u64()).sum();
        if used > 0 {
            self.compacted = false;
            self.context_tokens = used;
        }
        let wrote = |k: &str| usage["cache_creation"][k].as_u64().is_some_and(|n| n > 0);
        if wrote("ephemeral_1h_input_tokens") {
            self.cache_ttl = 3600;
        } else if wrote("ephemeral_5m_input_tokens") {
            self.cache_ttl = 300;
        }
        let cached = ["cache_read_input_tokens", "cache_creation_input_tokens"].iter().any(|k| usage[*k].as_u64().is_some_and(|n| n > 0));
        if cached && self.cache_ttl > 0 {
            self.cache_until = Timestamp::now().as_millisecond() + self.cache_ttl * 1000;
        }
    }

    pub fn set_model_line(&mut self, model: &str) -> Result<String, String> {
        if model.is_empty() || model.len() > 64 || !model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_')) {
            return Err("That isn't a model name.".into());
        }
        self.model = model.to_string();
        Ok(json!({ "type": "control_request", "request_id": format!("model-{model}"), "request": { "subtype": "set_model", "model": model } }).to_string())
    }

    fn apply_todos(&mut self, input: &Value) {
        self.todos = input["todos"]
            .as_array()
            .into_iter()
            .flatten()
            .take(MAX_TODOS)
            .filter_map(|t| {
                let content = cap(t["content"].as_str()?.trim(), 300);
                let status = t["status"].as_str().filter(|s| matches!(*s, "pending" | "in_progress" | "completed")).unwrap_or("pending");
                Some(Todo { content, status: status.into(), active_form: cap(t["activeForm"].as_str().unwrap_or("").trim(), 300) })
            })
            .collect();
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
                Some("tool_use" | "server_tool_use" | "mcp_tool_use") => {
                    let id = block["id"].as_str().unwrap_or("");
                    if !id.is_empty() && self.seen.insert(id.to_string()) {
                        let name = block["name"].as_str().unwrap_or("tool");
                        if name == "TodoWrite" {
                            self.apply_todos(&block["input"]);
                        }
                        self.add(tool_item(name, &block["input"], id));
                        self.tools_seen += 1;
                    }
                }
                Some(other) if !HIDDEN_BLOCKS.contains(&other) && self.seen.insert(format!("{message_id}:{other}")) => {
                    self.push("note", cap(&format!("[{other}]"), MAX_LINE_CHARS));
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
        let verdict = match policy::decide(tool, input, &self.root) {
            Verdict::Ask if policy::reads_reference(tool, input, &self.ref_roots) => Verdict::Allow,
            other => other,
        };
        match verdict {
            Verdict::Allow => {
                self.note_change(tool, input);
                out.replies.push(allow_line(request_id, input));
            }
            Verdict::Question => {
                let pending = question_for(request_id, input);
                if pending.questions.is_empty() {
                    out.replies.push(deny_line(request_id, "The question could not be read."));
                    return;
                }
                self.pending.push(pending.clone());
                self.status = Status::Waiting;
                out.asked = Some(pending);
            }
            Verdict::Ask => {
                let mut pending = pending_for(request_id, tool, input);
                pending.outside = pending.destructive && input["command"].as_str().is_some_and(|c| policy::deletes_outside(c, &self.root));
                if self.allow_all && !stops_allow_all(&pending) {
                    self.note_change(tool, input);
                    out.replies.push(allow_line(request_id, input));
                    return;
                }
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
        let tools = std::mem::take(&mut self.tools_seen);
        packs::usage::record(&mut self.turns, v, self.cost_usd, self.resumed.is_some(), tools);
        if let Some(turn) = self.turns.last_mut() {
            turn.context = self.context_tokens;
        }
        self.advice = packs::usage::advice(&self.turns, self.context_pct);
        self.cost_usd = v["total_cost_usd"].as_f64().filter(|_| !self.local).or(self.cost_usd);
        self.pending.clear();
        let silent_command = self.items.last().is_some_and(|i| i.kind == "you" && i.text.trim_start().starts_with('/'));
        if self.interrupting && v["subtype"] == "error_during_execution" {
            self.interrupting = false;
            self.status = Status::Idle;
            self.push("note", "Interrupted. The chat is still open: send your next message when you are ready.".into());
        } else if silent_command && v["subtype"] == "error_during_execution" {
            self.status = Status::Idle;
            self.push("note", "That command did not do anything. For /compact this usually means the conversation is still too short to summarise.".into());
        } else if v["is_error"] == true {
            self.interrupting = false;
            self.status = Status::Error;
            self.error = cap(v["result"].as_str().unwrap_or("Claude Code reported an error."), MAX_ERROR_CHARS);
        } else {
            self.interrupting = false;
            self.status = Status::Idle;
            self.note_silent_command();
        }
    }

    fn note_silent_command(&mut self) {
        let Some(last) = self.items.last().filter(|i| i.kind == "you") else { return };
        let command = last.text.split_whitespace().next().unwrap_or("");
        if !command.starts_with('/') {
            return;
        }
        if command == "/compact" {
            self.context_tokens = 0;
            self.context_pct = None;
            self.compacted = true;
        }
        let text = if command == "/compact" { "Compacted: earlier messages were summarized, so the next messages cost less. The context size shows again after your next message." } else { "The command finished. It prints nothing." };
        self.push("note", text.into());
    }

    fn resume_if_clear(&mut self) {
        if self.pending.is_empty() && self.status == Status::Waiting {
            self.status = Status::Working;
        }
    }

    pub fn answer(&mut self, request_id: &str, answers: &HashMap<String, String>) -> Result<String, String> {
        let at = self.pending.iter().position(|p| p.request_id == request_id && p.kind == "question").ok_or("That question is no longer waiting.")?;
        let questions = &self.pending[at].questions;
        for q in questions {
            let given = answers.get(&q.question).map(|a| a.trim()).unwrap_or("");
            if given.is_empty() || given.chars().count() > MAX_ANSWER_CHARS {
                return Err("Answer every question first.".into());
            }
        }
        if answers.keys().any(|k| !questions.iter().any(|q| q.question == *k)) {
            return Err("That answer doesn't belong to this question.".into());
        }
        let pending = self.pending.remove(at);
        self.resume_if_clear();
        let mut updated = pending.input.clone();
        updated["answers"] = json!(answers);
        Ok(allow_line(request_id, &updated))
    }

    /// The owner clicked "Allow all in this chat": from now on every request this chat makes is
    /// allowed, except deletes outside the project and forced pushes, which still wait. Returns the replies
    /// for the requests already waiting.
    pub fn enable_allow_all(&mut self) -> Vec<String> {
        self.allow_all = true;
        let waiting: Vec<String> = self.pending.iter().filter(|p| p.kind == "permission" && !stops_allow_all(p)).map(|p| p.request_id.clone()).collect();
        waiting.iter().filter_map(|id| self.decide(id, true).ok()).collect()
    }

    pub fn decide(&mut self, request_id: &str, allow: bool) -> Result<String, String> {
        let at = self.pending.iter().position(|p| p.request_id == request_id).ok_or("That request is no longer waiting.")?;
        if allow && self.pending[at].kind == "question" {
            return Err("Answer the question instead.".into());
        }
        let pending = self.pending.remove(at);
        self.resume_if_clear();
        if !allow {
            return Ok(deny_line(request_id, if pending.kind == "question" { "The user chose not to answer." } else { DECLINED }));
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
            self.error = if text.is_empty() { format!("{} ended without a result.", agent_name(self.agent)) } else { text };
        }
    }
}

fn is_result(line: &str) -> bool {
    line.contains("\"result\"") && serde_json::from_str::<Value>(line).is_ok_and(|v| v["type"] == "result")
}

fn succeeded(line: &str) -> bool {
    serde_json::from_str::<Value>(line).is_ok_and(|v| v["type"] == "result" && v["subtype"] == "success")
}

fn agent_name(agent: &str) -> &'static str {
    match agent {
        "copilot" => "Copilot",
        "codex" => "Codex",
        _ => "Claude Code",
    }
}

struct Entry {
    task: Task,
    pid: u32,
    stdin: Writer,
    alive: bool,
}

#[derive(Default)]
struct Inner {
    next: u64,
    entries: HashMap<String, Entry>,
    on_exit: Option<OnExit>,
    on_turn: Option<OnTurn>,
}

pub type OnTurn = Arc<dyn Fn(&Path, &str, bool) + Send + Sync>;

pub type OnExit = Arc<dyn Fn(&str) + Send + Sync>;
pub type OnAsk = Arc<dyn Fn(&str, &Pending) + Send + Sync>;

#[derive(Default, Clone)]
pub struct Tasks(Arc<Mutex<Inner>>);

pub type Writer = Arc<Mutex<Box<dyn Write + Send>>>;

fn write_line(stdin: &Mutex<Box<dyn Write + Send>>, line: &str) -> Result<(), String> {
    let mut stdin = stdin.lock().map_err(|e| e.to_string())?;
    stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).map_err(|e| format!("The agent is no longer listening: {e}"))
}

impl Tasks {
    fn with<T>(&self, id: &str, f: impl FnOnce(&mut Entry) -> T) -> Result<T, String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        inner.entries.get_mut(id).map(f).ok_or_else(|| "Unknown task.".to_string())
    }

    pub fn asks(&self) -> Vec<Ask> {
        self.list().into_iter().flat_map(|t| t.pending.into_iter().map(move |request| Ask { task: t.id.clone(), project: t.project.clone(), request })).collect()
    }

    pub fn list(&self) -> Vec<Task> {
        let Ok(inner) = self.0.lock() else { return Vec::new() };
        let mut tasks: Vec<(&str, Task)> = inner.entries.iter().map(|(id, e)| (id.as_str(), e.task.clone())).collect();
        tasks.sort_by_key(|(id, _)| id[1..].parse::<u64>().unwrap_or(0));
        tasks.into_iter().map(|(_, t)| t).collect()
    }

    fn release(&self, session: &str) -> Result<(), String> {
        let pids: Vec<u32> = {
            let mut inner = self.0.lock().map_err(|e| e.to_string())?;
            let held: Vec<String> = inner.entries.iter().filter(|(_, e)| e.task.session_id.as_deref().or(e.task.resumed.as_deref()) == Some(session)).map(|(id, _)| id.clone()).collect();
            if held.iter().any(|id| matches!(inner.entries[id].task.status, Status::Working | Status::Waiting)) {
                return Err("This chat is already open here and still working.".into());
            }
            let mut pids = Vec::new();
            for id in held {
                let Some(e) = inner.entries.get(&id) else { continue };
                if e.alive {
                    pids.push(e.pid);
                }
                if e.task.worktree.is_none() {
                    inner.entries.remove(&id);
                }
            }
            pids
        };
        for pid in pids {
            let _ = actions::kill_tree(pid);
        }
        Ok(())
    }

    fn next_id(&self) -> Result<String, String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        let live = inner.entries.values().filter(|e| matches!(e.task.status, Status::Working | Status::Waiting | Status::Idle)).count();
        if live >= MAX_RUNNING {
            return Err(format!("{MAX_RUNNING} tasks are already open. Stop or dismiss one first."));
        }
        inner.next += 1;
        Ok(format!("t{}-{}", Timestamp::now().as_millisecond(), inner.next))
    }

    pub fn start(&self, project: &str, folder: &Path, resume: Option<(&str, bool)>, model: Option<&str>, effort: Option<&str>, lean: bool, prompt: &str, images: &[Image], extra: &[PathBuf], run: Option<packs::Run>, on_ask: OnAsk) -> Result<String, String> {
        let prompt = prompt.trim();
        if prompt.is_empty() {
            return Err("The task cannot be empty.".into());
        }
        let local = model.is_some_and(|m| crate::local::name_of(m).is_some());
        if local && images.iter().any(|i| i.media_type == "application/pdf") {
            return Err("Local models can't read PDF files.".into());
        }
        if let Some(name) = model.and_then(crate::local::name_of).filter(|_| !images.is_empty()) {
            crate::local::accepts_pictures(name)?;
        }
        let effort = effort.filter(|_| !local);
        if let Some((session, false)) = resume {
            self.release(session)?;
        }
        let id = self.next_id()?;
        let mut task = Task::new(id.clone(), project.to_string(), folder)?;
        task.local = local;
        task.effort = effort.unwrap_or("").to_string();
        task.lean = lean;
        task.resumed = resume.map(|(id, _)| id.to_string());
        let preamble = run.as_ref().map(|r| r.preamble_file.clone());
        let plugins = run.as_ref().map(|r| r.plugins.clone()).unwrap_or_default();
        task.run = run;
        let first = task.add_user(prompt, images);
        task.announce();
        let mut child = actions::spawn_claude_task(folder, resume, model, effort, lean, extra, preamble.as_deref(), &plugins)?;
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = child.kill();
            return Err("Couldn't connect to Claude Code.".into());
        };
        let writer: Writer = Arc::new(Mutex::new(Box::new(stdin)));
        let hello = json!({ "type": "control_request", "request_id": "jharoka-commands", "request": { "subtype": "initialize" } });
        self.run(id, task, child, writer, BufReader::new(stdout).lines().map_while(Result::ok), stderr, &format!("{hello}\n{first}"), on_ask)
    }

    pub fn start_copilot(&self, project: &str, folder: &Path, resume: Option<&str>, prompt: &str, model: Option<&str>, effort: Option<&str>, images: &[Image], run: Option<packs::Run>, on_ask: OnAsk) -> Result<String, String> {
        let prompt = prompt.trim();
        if prompt.is_empty() {
            return Err("The task cannot be empty.".into());
        }
        if let Some(session) = resume {
            self.release(session)?;
        }
        let id = self.next_id()?;
        let mut task = Task::new(id.clone(), project.to_string(), folder)?;
        task.agent = "copilot";
        task.effort = effort.unwrap_or("").to_string();
        task.resumed = resume.map(String::from);
        let plugin = run.as_ref().and_then(|r| r.plugins.first().cloned());
        task.run = run;
        let first = task.add_user(prompt, images);
        task.announce();
        task.push("note", "Copilot decides what to ask about. Its own settings can allow some actions without asking, which Jharoka cannot see.".into());
        let child = actions::spawn_copilot_acp(folder, model, effort, plugin.as_deref())?;
        let (bridge, initialize) = acp::Bridge::new(&folder.to_string_lossy(), resume);
        self.run_protocol(id, task, child, bridge, initialize, &first, on_ask)
    }

    pub fn start_codex(&self, project: &str, folder: &Path, resume: Option<&str>, prompt: &str, model: Option<&str>, effort: Option<&str>, images: &[Image], run: Option<packs::Run>, on_ask: OnAsk) -> Result<String, String> {
        let prompt = prompt.trim();
        if prompt.is_empty() {
            return Err("The task cannot be empty.".into());
        }
        if model.is_some_and(|m| !actions::valid_model_alias(m)) || effort.is_some_and(|e| !actions::EFFORTS.contains(&e)) {
            return Err("That isn't a model or effort level.".into());
        }
        if let Some(session) = resume {
            self.release(session)?;
        }
        let id = self.next_id()?;
        let mut task = Task::new(id.clone(), project.to_string(), folder)?;
        task.agent = "codex";
        task.effort = effort.unwrap_or("").to_string();
        task.resumed = resume.map(String::from);
        let instructions = run.as_ref().map(|r| r.preamble.clone());
        task.run = run;
        let first = task.add_user(prompt, images);
        task.announce();
        task.push("note", "Codex runs read-only: it can read and run commands that change nothing. To write, use the network or leave that sandbox it asks first. Rules in its own settings can allow more without asking, which Jharoka cannot see.".into());
        let (mut bridge, initialize) = codex_task::Bridge::new(&folder.to_string_lossy(), resume, model, effort);
        if let Some(instructions) = instructions {
            bridge = bridge.with_instructions(instructions);
        }
        let child = actions::spawn_codex_server(folder)?;
        self.run_protocol(id, task, child, bridge, initialize, &first, on_ask)
    }

    fn run_protocol<P: acp::Protocol>(&self, id: String, task: Task, mut child: Child, bridge: P, initialize: String, first: &str, on_ask: OnAsk) -> Result<String, String> {
        let name = agent_name(task.agent);
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = child.kill();
            return Err(format!("Couldn't connect to {name}."));
        };
        let raw = Arc::new(Mutex::new(stdin));
        let bridge = Arc::new(Mutex::new(bridge));
        if let Err(e) = raw.lock().map_err(|e| e.to_string()).and_then(|mut w| w.write_all(format!("{initialize}\n").as_bytes()).and_then(|_| w.flush()).map_err(|e| e.to_string())) {
            let _ = child.kill();
            return Err(format!("{name} is no longer listening: {e}"));
        }
        let writer: Writer = Arc::new(Mutex::new(Box::new(acp::Translator::new(raw.clone(), bridge.clone()))));
        self.run(id, task, child, writer, acp::Feed::new(BufReader::new(stdout), raw, bridge), stderr, first, on_ask)
    }

    fn run(&self, id: String, task: Task, mut child: Child, writer: Writer, lines: impl Iterator<Item = String> + Send + 'static, stderr: impl Read + Send + 'static, first: &str, on_ask: OnAsk) -> Result<String, String> {
        let pid = child.id();
        self.turn(&task.shown_root, task.resumed.as_deref().unwrap_or_default(), true);
        if let Err(e) = write_line(&writer, first) {
            let _ = child.kill();
            return Err(e);
        }
        self.0.lock().map_err(|e| e.to_string())?.entries.insert(id.clone(), Entry { task, pid, stdin: writer.clone(), alive: true });
        self.watch(id.clone(), child, lines, stderr, writer, on_ask);
        Ok(id)
    }

    fn watch(&self, id: String, mut child: Child, lines: impl Iterator<Item = String> + Send + 'static, mut stderr: impl Read + Send + 'static, stdin: Writer, on_ask: OnAsk) {
        let tasks = self.clone();
        let errors = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        std::thread::spawn(move || {
            for line in lines {
                let Ok((outcome, project)) = tasks.with(&id, |e| (e.task.apply_line(&line), e.task.project.clone())) else { break };
                for reply in &outcome.replies {
                    let _ = write_line(&stdin, reply);
                }
                if let Some(pending) = &outcome.asked {
                    on_ask(&project, pending);
                }
                if succeeded(&line) {
                    tasks.remember(&id);
                }
                let retry = if succeeded(&line) { tasks.gate(&id) } else { None };
                if let Some(retry) = &retry {
                    let _ = write_line(&stdin, retry);
                } else if is_result(&line) {
                    tasks.mark_turn(&id, false);
                }
                if let Some(next) = tasks.take_queued(&id) {
                    let _ = tasks.send(&id, &next.body, &next.images);
                }
            }
            let _ = child.wait();
            let _ = tasks.with(&id, |e| e.alive = false);
            tasks.mark_turn(&id, false);
            let stderr = errors.join().unwrap_or_default();
            let _ = tasks.with(&id, |e| e.task.finish(&stderr));
            let session = tasks.with(&id, |e| e.task.session_id.clone()).ok().flatten();
            let hook = tasks.0.lock().ok().and_then(|i| i.on_exit.clone());
            if let (Some(session), Some(hook)) = (session, hook) {
                hook(&session);
            }
        });
    }

    pub fn set_on_turn(&self, hook: OnTurn) {
        if let Ok(mut inner) = self.0.lock() {
            inner.on_turn = Some(hook);
        }
    }

    fn turn(&self, folder: &Path, session: &str, begin: bool) {
        let hook = self.0.lock().ok().and_then(|i| i.on_turn.clone());
        if let Some(hook) = hook {
            hook(folder, session, begin);
        }
    }

    fn mark_turn(&self, id: &str, begin: bool) {
        if let Ok((folder, session)) = self.with(id, |e| (e.task.shown_root.clone(), e.task.session_id.clone().or_else(|| e.task.resumed.clone()).unwrap_or_default())) {
            self.turn(&folder, &session, begin);
        }
    }

    pub fn set_on_exit(&self, hook: OnExit) {
        if let Ok(mut inner) = self.0.lock() {
            inner.on_exit = Some(hook);
        }
    }

    fn remember(&self, id: &str) {
        let Ok(Some((run, session))) = self.with(id, |e| e.task.run.clone().zip(e.task.session_id.clone())) else { return };
        run.remember(&session);
    }

    fn gate(&self, id: &str) -> Option<String> {
        let (mut run, folder) = self
            .with(id, |e| {
                let run = e.task.run.clone().filter(|r| r.open() && e.task.status == Status::Idle)?;
                e.task.status = Status::Working;
                Some((run, e.task.shown_root.clone()))
            })
            .ok()??;
        let verdict = run.after_turn(&folder);
        let review = match &verdict {
            packs::Verdict::Passed(Some(diff)) if self.with(id, |e| e.task.agent).ok()? == "claude" => Some(actions::claude_oneshot("sonnet", packs::REVIEW_SYSTEM, diff, REVIEW_TIMEOUT).unwrap_or_else(|e| format!("The review could not run: {e}"))),
            _ => None,
        };
        self.with(id, |e| {
            if let Some(review) = review {
                e.task.push("note", cap(&format!("Fresh review of the change (Claude Code · Sonnet · Auto effort):\n{}", review.trim()), MAX_TEXT_CHARS));
            }
            e.task.apply_gate(run, verdict)
        })
        .ok()?
    }

    fn take_queued(&self, id: &str) -> Option<Queued> {
        self.with(id, |e| if e.task.status == Status::Idle && !e.task.queued.is_empty() { Some(e.task.queued.remove(0)) } else { None }).ok().flatten()
    }

    pub fn queue(&self, id: &str, message: &str, files: Vec<String>, body_extra: &str, images: Vec<Image>) -> Result<(), String> {
        let message = message.trim();
        if message.is_empty() {
            return Err("The message cannot be empty.".into());
        }
        self.with(id, |e| {
            if !matches!(e.task.status, Status::Working | Status::Waiting) {
                return Err("That chat isn't busy, so send the message directly.".to_string());
            }
            if e.task.queued.len() >= MAX_QUEUED {
                return Err(format!("{MAX_QUEUED} messages are already waiting for that chat."));
            }
            let held: usize = e.task.queued.iter().flat_map(|q| &q.images).map(|i| i.data.len()).sum();
            if held + images.iter().map(|i| i.data.len()).sum::<usize>() > MAX_QUEUED_BYTES {
                return Err("The waiting messages already hold too many files. Send some first.".to_string());
            }
            e.task.queued.push(Queued { text: message.to_string(), files, body: format!("{message}{body_extra}"), images });
            Ok(())
        })?
    }

    pub fn unqueue(&self, id: &str, index: usize) -> Result<(), String> {
        self.with(id, |e| if index < e.task.queued.len() { e.task.queued.remove(index); Ok(()) } else { Err("That message is no longer waiting.".to_string()) })?
    }

    pub fn steer(&self, id: &str, message: &str, images: &[Image]) -> Result<(), String> {
        let message = message.trim();
        if message.is_empty() {
            return Err("The message cannot be empty.".into());
        }
        let (line, stdin) = self.with(id, |e| {
            if e.task.status != Status::Working {
                return Err("Steering only works while the agent is working. Queue the message instead.".to_string());
            }
            Ok((e.task.add_user(message, images), e.stdin.clone()))
        })??;
        write_line(&stdin, &line)
    }

    pub fn interrupt(&self, id: &str) -> Result<(), String> {
        let (line, stdin) = self.with(id, |e| {
            if !matches!(e.task.status, Status::Working | Status::Waiting) {
                return Err("There is nothing to interrupt.".to_string());
            }
            e.task.interrupting = true;
            Ok((json!({ "type": "control_request", "request_id": "jharoka-interrupt", "request": { "subtype": "interrupt" } }).to_string(), e.stdin.clone()))
        })??;
        write_line(&stdin, &line)
    }

    pub fn send(&self, id: &str, message: &str, images: &[Image]) -> Result<(), String> {
        let message = message.trim();
        if message.is_empty() {
            return Err("The message cannot be empty.".into());
        }
        if !images.is_empty() {
            let (local, model) = self.with(id, |e| (e.task.local, e.task.model.clone()))?;
            if local {
                crate::local::accepts_pictures(&model)?;
            }
        }
        let (line, stdin) = self.with(id, |e| {
            if e.task.status != Status::Idle {
                return Err(format!("{} is still working on the last message.", agent_name(e.task.agent)));
            }
            Ok((e.task.add_user(message, images), e.stdin.clone()))
        })??;
        self.mark_turn(id, true);
        write_line(&stdin, &line)
    }

    pub fn answer(&self, id: &str, request_id: &str, answers: &HashMap<String, String>) -> Result<(), String> {
        let (line, stdin) = self.with(id, |e| e.task.answer(request_id, answers).map(|l| (l, e.stdin.clone())))??;
        write_line(&stdin, &line)
    }

    pub fn decide(&self, id: &str, request_id: &str, allow: bool) -> Result<(), String> {
        let (line, stdin) = self.with(id, |e| e.task.decide(request_id, allow).map(|l| (l, e.stdin.clone())))??;
        write_line(&stdin, &line)
    }

    pub fn allow_all(&self, id: &str) -> Result<(), String> {
        if self.with(id, |e| e.task.local)? {
            return Err("A chat on a local model always asks first.".into());
        }
        let (lines, stdin) = self.with(id, |e| (e.task.enable_allow_all(), e.stdin.clone()))?;
        lines.iter().try_for_each(|line| write_line(&stdin, line))
    }

    pub fn set_remote(&self, id: &str, on: bool) -> Result<(), String> {
        let (line, stdin) = self.with(id, |e| {
            if e.task.agent != "claude" || matches!(e.task.status, Status::Error | Status::Stopped) {
                return Err("Remote Control works on a running Claude chat.".to_string());
            }
            if on && e.task.local {
                return Err("Remote Control goes through Anthropic, so it is off for local models.".to_string());
            }
            if !on {
                e.task.remote = false;
            }
            let first = e.task.items.iter().find(|i| i.kind == "you").map_or("", |i| first_line(&i.text));
            let name = crate::remote::phone_name(&format!("{} {first}", e.task.project));
            Ok((json!({ "type": "control_request", "request_id": REMOTE_REQUEST, "request": { "subtype": "remote_control", "enabled": on, "name": name } }).to_string(), e.stdin.clone()))
        })??;
        write_line(&stdin, &line)
    }

    pub fn ask_again(&self, id: &str) -> Result<(), String> {
        self.with(id, |e| e.task.allow_all = false)
    }

    pub fn reply_text(&self, id: &str) -> Result<Option<String>, String> {
        self.with(id, |e| e.task.items.iter().rev().find(|i| i.kind == "agent").map(|i| i.text.clone()))
    }

    pub fn folder(&self, id: &str) -> Result<PathBuf, String> {
        self.with(id, |e| e.task.folder().to_path_buf())
    }

    pub fn set_model(&self, id: &str, model: &str) -> Result<(), String> {
        if self.with(id, |e| e.task.local)? {
            return Err("This chat runs on a local model. Start a new chat to use another one.".into());
        }
        let (line, stdin) = self.with(id, |e| e.task.set_model_line(model).map(|l| (l, e.stdin.clone())))??;
        write_line(&stdin, &line)
    }

    pub fn refer(&self, id: &str, picked: &crate::refs::Picked) -> Result<(), String> {
        self.with(id, |e| {
            for (key, root) in picked.keys.iter().zip(&picked.roots) {
                if !e.task.refs.contains(key) {
                    e.task.refs.push(key.clone());
                }
                if !e.task.ref_roots.contains(root) {
                    e.task.ref_roots.push(root.clone());
                }
            }
        })
    }

    pub fn project_of(&self, id: &str) -> Result<String, String> {
        self.with(id, |e| e.task.project.clone())
    }

    pub fn agent_of(&self, id: &str) -> Result<&'static str, String> {
        self.with(id, |e| e.task.agent)
    }

    pub fn touched(&self, id: &str) -> Result<Touched, String> {
        self.with(id, |e| Touched { project: e.task.project.clone(), folder: e.task.folder().to_path_buf(), files: e.task.files.clone(), refs: e.task.refs.clone(), isolated: e.task.worktree.is_some(), session: e.task.session_id.clone().or_else(|| e.task.resumed.clone()) })
    }

    pub fn set_worktree(&self, id: &str, copy: crate::isolation::Worktree) -> Result<(), String> {
        self.with(id, |e| e.task.worktree = Some(copy))
    }

    pub fn copy_of(&self, id: &str) -> Result<(crate::isolation::Worktree, String, Status), String> {
        self.with(id, |e| {
            let title = e.task.items.iter().find(|i| i.kind == "you").map(|i| i.text.clone()).unwrap_or_default();
            e.task.worktree.clone().map(|w| (w, title, e.task.status))
        })?
        .ok_or_else(|| "This task has no isolated copy.".to_string())
    }

    pub fn checks_failed(&self, id: &str) -> Result<bool, String> {
        self.with(id, |e| e.task.workflow.as_ref().is_some_and(|w| w.failed))
    }

    pub fn forget(&self, id: &str) -> Result<(), String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        inner.entries.remove(id).map(|_| ()).ok_or_else(|| "Unknown task.".to_string())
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
                if let Some(entry) = inner.entries.remove(id).filter(|e| e.alive) {
                    let _ = actions::kill_tree(entry.pid);
                }
                Ok(())
            }
            Some(Status::Idle) => {
                if let Some(entry) = inner.entries.remove(id) {
                    let _ = actions::kill_tree(entry.pid);
                }
                Ok(())
            }
            Some(_) => Err("Stop this chat before closing it.".into()),
            None => Err("Unknown task.".into()),
        }
    }

    pub fn stop_all(&self) {
        let pids: Vec<u32> = self.0.lock().map(|i| i.entries.values().filter(|e| e.alive).map(|e| e.pid).collect()).unwrap_or_default();
        for pid in pids {
            let _ = actions::kill_tree(pid);
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn continuing_a_chat_drops_the_old_holder_but_never_a_working_one() {
        let tasks = Tasks::default();
        let folder = std::env::temp_dir();
        let add = |id: &str, status: Status, session: Option<&str>, resumed: Option<&str>| {
            let mut t = Task::new(id.into(), "demo".into(), &folder).unwrap();
            (t.status, t.session_id, t.resumed) = (status, session.map(String::from), resumed.map(String::from));
            let stdin: Writer = Arc::new(Mutex::new(Box::new(std::io::sink())));
            tasks.0.lock().unwrap().entries.insert(id.into(), Entry { task: t, pid: 0, stdin, alive: false });
        };
        add("t1", Status::Error, Some("a"), None);
        add("t2", Status::Error, None, Some("a"));
        add("t3", Status::Working, Some("b"), None);
        add("t4", Status::Idle, Some("forked"), Some("a"));
        tasks.release("a").unwrap();
        assert!(tasks.release("b").is_err());
        assert_eq!(tasks.list().iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["t3", "t4"]);
    }

    use super::*;
    use crate::acp::Feed;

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
    fn remote_control_state_and_phone_turns_are_tracked() {
        let dir = sandbox("remote");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"bridge_state","state":"connected"}"#);
        assert!(t.remote);
        t.status = Status::Idle;
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"s"}"#);
        assert_eq!(t.status, Status::Working);
        t.apply_line(r#"{"type":"system","subtype":"bridge_state","state":"disconnected"}"#);
        assert!(!t.remote);
        t.apply_line(r#"{"type":"control_response","response":{"subtype":"error","request_id":"jharoka-remote","error":"Not signed in"}}"#);
        assert!(t.items.last().unwrap().text.ends_with("Not signed in"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn init_records_the_session_id() {
        let dir = sandbox("init");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"abc"}"#);
        t.apply_line(r#"{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_type":"local_bash"}]}"#);
        assert!(!t.agents_running);
        t.apply_line(r#"{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_type":"local_agent"}]}"#);
        t.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"abc"}"#);
        assert!(t.agents_running && t.status == Status::Idle);
        t.apply_line(r#"{"type":"system","subtype":"background_tasks_changed","tasks":[]}"#);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"abc"}"#);
        assert!(!t.agents_running && t.status == Status::Working);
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
        assert_eq!(t.items, vec![Item { kind: "agent", text: "Reading it.".into(), ..Default::default() }, tool_item("Bash", &json!({ "command": "ls -la\nmore" }), "u1")]);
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
    fn allow_all_for_a_chat_stops_only_for_forced_pushes() {
        let dir = sandbox("allowall");
        let mut t = task(&dir);
        let first = t.apply_line(&request("r1", "Bash", json!({ "command": "git diff --stat" })));
        assert!(first.replies.is_empty());
        let lines = t.enable_allow_all();
        assert_eq!(lines.len(), 1);
        assert_eq!(behavior(&lines[0]), "allow");
        assert_eq!(t.status, Status::Working);
        let next = t.apply_line(&request("r2", "Bash", json!({ "command": "python - <<'EOF'\nprint(1)\nEOF" })));
        assert_eq!(behavior(&next.replies[0]), "allow");
        assert!(next.asked.is_none());
        let inside = t.apply_line(&request("r4", "Bash", json!({ "command": "rm -rf build" })));
        assert_eq!(behavior(&inside.replies[0]), "allow");
        let risky = t.apply_line(&request("r3", "Bash", json!({ "command": "git push --force" })));
        assert!(risky.replies.is_empty());
        assert!(risky.asked.is_some());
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

    fn ask_input() -> Value {
        json!({ "questions": [{ "question": "Which color?", "header": "Color", "multiSelect": false, "options": [{ "label": "Red", "description": "warm" }, { "label": "Blue", "description": "cool" }] }] })
    }

    #[test]
    fn a_question_waits_for_an_answer_and_sends_it_back_with_the_questions() {
        let dir = sandbox("question");
        let mut t = task(&dir);
        let out = t.apply_line(&request("q1", "AskUserQuestion", ask_input()));
        let asked = out.asked.expect("asked");
        assert_eq!((asked.kind, asked.summary.as_str(), asked.questions.len(), asked.questions[0].options.len()), ("question", "Claude has a question", 1, 2));
        assert_eq!(t.status, Status::Waiting);
        let answers = HashMap::from([("Which color?".to_string(), "Blue".to_string())]);
        let line = t.answer("q1", &answers).unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["response"]["response"]["behavior"], "allow");
        assert_eq!(v["response"]["response"]["updatedInput"]["answers"]["Which color?"], "Blue");
        assert_eq!(v["response"]["response"]["updatedInput"]["questions"][0]["header"], "Color");
        assert_eq!(t.status, Status::Working);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_question_cannot_be_allowed_and_needs_every_answer() {
        let dir = sandbox("question-rules");
        let mut t = task(&dir);
        t.apply_line(&request("q2", "AskUserQuestion", ask_input()));
        assert!(t.decide("q2", true).is_err());
        assert!(t.answer("q2", &HashMap::new()).is_err());
        assert!(t.answer("q2", &HashMap::from([("Which color?".to_string(), "  ".to_string())])).is_err());
        assert!(t.answer("q2", &HashMap::from([("Which color?".to_string(), "Red".to_string()), ("Other".to_string(), "x".to_string())])).is_err());
        assert!(t.answer("nope", &HashMap::new()).is_err());
        assert_eq!(behavior(&t.decide("q2", false).unwrap()), "deny");
        t.apply_line(&request("q3", "Bash", json!({ "command": "ls -la" })));
        assert!(t.answer("q3", &HashMap::new()).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_unreadable_question_is_declined_instead_of_hanging() {
        let dir = sandbox("question-empty");
        let mut t = task(&dir);
        let out = t.apply_line(&request("q4", "AskUserQuestion", json!({ "questions": [] })));
        assert_eq!(behavior(&out.replies[0]), "deny");
        assert!(out.asked.is_none() && t.pending.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_copilot_turn_goes_through_the_same_permission_policy() {
        let dir = sandbox("copilot-turn");
        let inside = dir.join("src").join("a.txt");
        let mut t = task(&dir);
        t.agent = "copilot";
        let user = t.add_user("Make a file and run the tests", &[]);
        let raw = Arc::new(Mutex::new(Vec::<u8>::new()));
        let (bridge, init) = acp::Bridge::new(&dir.to_string_lossy(), None);
        let bridge: acp::Shared<acp::Bridge> = Arc::new(Mutex::new(bridge));
        raw.lock().unwrap().extend_from_slice(format!("{init}\n").as_bytes());
        let mut writer = acp::Translator::new(raw.clone(), bridge.clone());
        writeln!(writer, "{user}").unwrap();
        let ask = |id: u64, tool: &str, title: &str, kind: &str, extra: Value| {
            let mut call = json!({ "toolCallId": tool, "title": title, "kind": kind });
            call.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": { "toolCall": call, "options": [{ "optionId": "y", "kind": "allow_once" }, { "optionId": "n", "kind": "reject_once" }] } }).to_string()
        };
        let script = [
            r#"{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":1}}"#.to_string(),
            r#"{"jsonrpc":"2.0","id":2,"result":{"sessionId":"cp-1"}}"#.to_string(),
            json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Creating it." } } } }).to_string(),
            ask(10, "w1", "Write a.txt", "edit", json!({ "locations": [{ "path": inside.to_string_lossy() }] })),
            ask(11, "w2", "Edit outside", "edit", json!({ "locations": [{ "path": "/somewhere/else.txt" }] })),
            ask(12, "b1", "Run tests", "execute", json!({ "rawInput": { "command": "npm test" } })),
        ];
        let mut asked = Vec::new();
        for line in Feed::new(std::io::Cursor::new(script.join("\n")), raw.clone(), bridge.clone()) {
            let out = t.apply_line(&line);
            for reply in &out.replies {
                writeln!(writer, "{reply}").unwrap();
            }
            asked.extend(out.asked);
        }
        assert_eq!(t.session_id.as_deref(), Some("cp-1"));
        assert_eq!(t.files.iter().map(|f| f.replace('\\', "/")).collect::<Vec<_>>(), ["src/a.txt"]);
        assert_eq!(asked.iter().map(|p| (p.tool.as_str(), p.detail.as_str())).collect::<Vec<_>>().len(), 2);
        assert_eq!(t.pending.iter().map(|p| p.tool.as_str()).collect::<Vec<_>>(), ["Edit", "Bash"]);
        assert_eq!(t.pending[1].detail, "npm test");
        assert_eq!(t.status, Status::Waiting);
        let sent: Vec<Value> = String::from_utf8(raw.lock().unwrap().clone()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        let answer = |id: u64| sent.iter().find(|m| m["id"] == id && m.get("result").is_some()).map(|m| m["result"]["outcome"].clone());
        assert_eq!(answer(10), Some(json!({ "outcome": "selected", "optionId": "y" })));
        assert_eq!(answer(11), None);
        let (edit_id, bash_id) = (t.pending[0].request_id.clone(), t.pending[1].request_id.clone());
        writeln!(writer, "{}", t.decide(&edit_id, false).unwrap()).unwrap();
        writeln!(writer, "{}", t.decide(&bash_id, true).unwrap()).unwrap();
        let sent: Vec<Value> = String::from_utf8(raw.lock().unwrap().clone()).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        let answer = |id: u64| sent.iter().find(|m| m["id"] == id && m.get("result").is_some()).map(|m| m["result"]["outcome"]["optionId"].clone());
        assert_eq!((answer(11), answer(12)), (Some(json!("n")), Some(json!("y"))));
        let end = Feed::new(std::io::Cursor::new(r#"{"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}}"#), raw, bridge).collect::<Vec<_>>();
        for line in end {
            t.apply_line(&line);
        }
        assert_eq!(t.status, Status::Idle);
        assert!(t.items.iter().any(|i| i.kind == "agent" && i.text == "Creating it."));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_command_that_prints_nothing_still_says_it_finished() {
        let dir = sandbox("silent-command");
        let mut t = task(&dir);
        t.add_user("/compact", &[]);
        t.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s1"}"#);
        assert_eq!(t.status, Status::Idle);
        assert!(t.items.last().is_some_and(|i| i.kind == "note" && i.text.starts_with("Compacted")));
        let mut other = task(&dir);
        other.add_user("/review", &[]);
        other.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s2"}"#);
        assert!(other.items.last().is_some_and(|i| i.text.contains("prints nothing")));
        let mut plain = task(&dir);
        plain.add_user("hello", &[]);
        plain.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s3"}"#);
        assert_eq!(plain.items.last().map(|i| i.kind), Some("you"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_reported_context_size_sets_the_percentage_against_its_own_window() {
        let dir = sandbox("context-size");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"context","used":18310,"size":922000}"#);
        assert_eq!((t.context_tokens, t.context_pct), (18310, Some(2)));
        t.apply_line(r#"{"type":"system","subtype":"context","used":500000,"size":1000000}"#);
        assert_eq!(t.context_pct, Some(50));
        t.apply_line(r#"{"type":"system","subtype":"context","used":5,"size":0}"#);
        assert_eq!(t.context_pct, Some(50));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn messages_wait_in_order_and_can_be_taken_back_and_compact_clears_the_context() {
        let dir = sandbox("queue");
        let tasks = Tasks::default();
        let mut t = task(&dir);
        t.apply_line(&json!({ "type": "assistant", "message": { "id": "m", "content": [], "usage": { "input_tokens": 90_000 } } }).to_string());
        assert_eq!((t.context_tokens, t.context_pct), (90_000, None));
        t.add_user("/compact", &[]);
        t.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s"}"#);
        assert_eq!((t.context_tokens, t.context_pct), (0, None));
        t.status = Status::Working;
        let (child_stdin, id) = (Arc::new(Mutex::new(Box::new(Vec::<u8>::new()) as Box<dyn Write + Send>)), "t1".to_string());
        let mut inner = tasks.0.lock().unwrap();
        inner.entries.insert(id.clone(), Entry { task: t, pid: 0, stdin: child_stdin, alive: false });
        drop(inner);
        tasks.queue(&id, " first ", vec![], "", vec![]).unwrap();
        tasks.queue(&id, "second", vec!["a.png".into()], "\n\nFILE", vec![Image { media_type: "image/png", data: "AAAA".into() }]).unwrap();
        assert!(tasks.queue(&id, "   ", vec![], "", vec![]).is_err());
        assert_eq!(tasks.list()[0].queued.iter().map(|q| q.text.as_str()).collect::<Vec<_>>(), ["first", "second"]);
        tasks.unqueue(&id, 0).unwrap();
        assert!(tasks.unqueue(&id, 5).is_err());
        assert_eq!(tasks.take_queued(&id), None);
        tasks.with(&id, |e| e.task.status = Status::Idle).unwrap();
        let next = tasks.take_queued(&id).unwrap();
        assert_eq!((next.text.as_str(), next.body.as_str(), next.files.clone(), next.images.len()), ("second", "second\n\nFILE", vec!["a.png".to_string()], 1));
        assert_eq!(tasks.take_queued(&id), None);
        assert!(tasks.queue(&id, "late", vec![], "", vec![]).is_err());
        tasks.with(&id, |e| e.task.status = Status::Working).unwrap();
        for n in 0..5 {
            tasks.queue(&id, &format!("m{n}"), vec![], "", vec![]).unwrap();
        }
        assert!(tasks.queue(&id, "one too many", vec![], "", vec![]).unwrap_err().contains("already waiting"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_interrupted_chat_goes_back_to_ready_instead_of_failing() {
        let dir = sandbox("interrupt");
        let mut t = task(&dir);
        t.add_user("go", &[]);
        t.interrupting = true;
        t.apply_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"s"}"#);
        assert_eq!(t.status, Status::Idle);
        assert!(t.items.last().is_some_and(|i| i.kind == "note" && i.text.starts_with("Interrupted")));
        assert!(t.error.is_empty());
        let mut other = task(&dir);
        other.add_user("go", &[]);
        other.apply_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true,"result":"boom"}"#);
        assert_eq!(other.status, Status::Error);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn steering_is_only_for_a_working_chat() {
        let dir = sandbox("steer");
        let tasks = Tasks::default();
        let writer: Writer = Arc::new(Mutex::new(Box::new(Vec::<u8>::new())));
        let mut t = task(&dir);
        t.status = Status::Working;
        tasks.0.lock().unwrap().entries.insert("t1".into(), Entry { task: t, pid: 0, stdin: writer.clone(), alive: false });
        tasks.steer("t1", "  also do this  ", &[]).unwrap();
        assert!(tasks.list()[0].items.last().is_some_and(|i| i.kind == "you" && i.text == "also do this"));
        assert!(tasks.steer("t1", "  ", &[]).is_err());
        tasks.with("t1", |e| e.task.status = Status::Idle).unwrap();
        assert!(tasks.steer("t1", "late", &[]).is_err());
        assert!(tasks.interrupt("t1").is_err());
        tasks.with("t1", |e| { e.task.status = Status::Working; e.task.agent = "copilot"; }).unwrap();
        tasks.steer("t1", "x", &[]).unwrap();
        tasks.interrupt("t1").unwrap();
        assert!(tasks.with("t1", |e| e.task.interrupting).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn long_messages_can_be_queued_and_steered() {
        let dir = sandbox("long-message");
        let tasks = Tasks::default();
        let mut t = task(&dir);
        t.status = Status::Working;
        let writer: Writer = Arc::new(Mutex::new(Box::new(Vec::<u8>::new())));
        tasks.0.lock().unwrap().entries.insert("t1".into(), Entry { task: t, pid: 0, stdin: writer, alive: false });
        let message = format!("{}end", "long text ".repeat(2_100));
        tasks.queue("t1", &message, vec![], "", vec![]).unwrap();
        assert_eq!(tasks.list()[0].queued[0].text, message);
        tasks.steer("t1", &message, &[]).unwrap();
        assert_eq!(tasks.list()[0].items.last().unwrap().text, message);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn compacting_marks_the_size_unknown_until_the_next_reply_and_an_empty_compact_is_not_a_failure() {
        let dir = sandbox("compact-state");
        let mut t = task(&dir);
        t.add_user("/compact", &[]);
        t.apply_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","session_id":"s"}"#);
        assert!(t.compacted && t.context_pct.is_none());
        t.add_user("carry on", &[]);
        t.apply_line(&json!({ "type": "assistant", "message": { "id": "m", "content": [], "usage": { "input_tokens": 20_000 } } }).to_string());
        assert!(!t.compacted && t.context_tokens == 20_000);
        let mut short = task(&dir);
        short.add_user("/compact", &[]);
        short.apply_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"s"}"#);
        assert_eq!(short.status, Status::Idle);
        assert!(short.items.last().is_some_and(|i| i.text.contains("too short")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn startup_describes_the_session_for_the_details_panel() {
        let dir = sandbox("details");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"s","claude_code_version":"2.1.346","permissionMode":"default","output_style":"default","plugins":[{"name":"ponytail","path":"x"},{"name":"caveman"}],"mcp_servers":[{"name":"docs","status":"connected"},{"status":"x"}],"agents":["Explore","claude"],"tools":["Read","Edit","Bash"],"skills":["a","b"]}"#);
        let d = &t.details;
        assert_eq!((d.version.as_str(), d.permission_mode.as_str(), d.tools, d.skills), ("2.1.346", "default", 3, 2));
        assert_eq!(d.plugins, ["ponytail", "caveman"]);
        assert_eq!(d.mcp, vec![McpServer { name: "docs".into(), status: "connected".into() }]);
        assert_eq!(d.agents, ["Explore", "claude"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_context_follows_the_latest_main_message_only() {
        let dir = sandbox("context");
        let mut t = task(&dir);
        let line = |parent: Value, input: u64, cached: u64| json!({ "type": "assistant", "parent_tool_use_id": parent, "message": { "id": format!("m{input}"), "content": [], "usage": { "input_tokens": input, "cache_read_input_tokens": cached, "cache_creation_input_tokens": 10 } } }).to_string();
        t.apply_line(&line(Value::Null, 2, 99_990));
        assert_eq!((t.context_tokens, t.context_pct), (100_002, None));
        t.apply_line(&line(json!("toolu_sub"), 9, 900_000));
        assert_eq!(t.context_tokens, 100_002);
        t.apply_line(&line(Value::Null, 2, 149_990));
        assert_eq!((t.context_tokens, t.context_pct), (150_002, None));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn changing_the_model_sends_a_request_and_learns_the_real_name() {
        let dir = sandbox("model");
        let mut t = task(&dir);
        let line = t.set_model_line("sonnet").unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!((v["request"]["subtype"].as_str(), v["request"]["model"].as_str()), (Some("set_model"), Some("sonnet")));
        assert_eq!(t.model, "sonnet");
        t.apply_line(r#"{"type":"control_response","response":{"subtype":"success","request_id":"model-sonnet","response":{"model":"claude-sonnet-5-5"}}}"#);
        assert_eq!(t.model, "claude-sonnet-5-5");
        for bad in ["", "a b", "x;rm", "../x", &"m".repeat(65)] {
            assert!(t.set_model_line(bad).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn startup_lists_the_commands_skills_and_model() {
        let dir = sandbox("init-commands");
        let mut t = task(&dir);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"s","model":"claude-opus-5-5","slash_commands":["compact","review"],"skills":["review","ponytail:ponytail"]}"#);
        assert_eq!(t.model, "claude-opus-5-5");
        assert_eq!(t.commands, ["compact", "ponytail:ponytail", "review"]);
        t.apply_line(r#"{"type":"system","subtype":"init","session_id":"s"}"#);
        assert_eq!(t.commands.len(), 3);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_plan_follows_the_agents_todo_list() {
        let dir = sandbox("todos");
        let mut t = task(&dir);
        let todos = json!({ "todos": [{ "content": "Read code", "status": "completed", "activeForm": "Reading code" }, { "content": "Write fix", "status": "in_progress", "activeForm": "Writing fix" }, { "content": "Odd", "status": "mystery" }, { "status": "pending" }] });
        let line = json!({ "type": "assistant", "message": { "id": "m9", "content": [{ "type": "tool_use", "id": "u9", "name": "TodoWrite", "input": todos }] } }).to_string();
        t.apply_line(&line);
        let view: Vec<(&str, &str)> = t.todos.iter().map(|d| (d.content.as_str(), d.status.as_str())).collect();
        assert_eq!(view, [("Read code", "completed"), ("Write fix", "in_progress"), ("Odd", "pending")]);
        assert_eq!(t.items.last().unwrap().kind, "tool");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn new_kinds_of_output_show_up_instead_of_vanishing() {
        let dir = sandbox("unknown-blocks");
        let mut t = task(&dir);
        let line = |blocks: Value| json!({ "type": "assistant", "message": { "id": "m10", "content": blocks } }).to_string();
        t.apply_line(&line(json!([{ "type": "thinking", "thinking": "hmm" }, { "type": "web_search_result", "x": 1 }])));
        t.apply_line(&line(json!([{ "type": "web_search_result", "x": 1 }])));
        t.apply_line(&line(json!([{ "type": "mcp_tool_use", "id": "m1", "name": "mcp__docs__search", "input": { "path": "readme" } }])));
        assert_eq!(t.items, vec![Item { kind: "note", text: "[web_search_result]".into(), ..Default::default() }, Item { kind: "tool", text: "mcp__docs__search: readme".into(), ..Default::default() }]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unknown_requests_get_an_error() {
        let dir = sandbox("refuse");
        let mut t = task(&dir);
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
        let id = tasks.start("demo", &dir, None, None, None, false, prompt, &[], &[], None, on_ask).unwrap();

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

    const GOLDEN: [(&str, &str, &str, &str); 10] = [
        ("add", "", "Add an exported function add(a, b) to lib.js.", "assert.equal(m.add(2, 3), 5);"),
        ("clamp", "", "Add an exported function clamp(n, low, high) to lib.js.", "assert.equal(m.clamp(9, 0, 5), 5); assert.equal(m.clamp(-1, 0, 5), 0);"),
        ("off-by-one", "export const last = (list) => list[list.length];\n", "Fix the bug in last() in lib.js.", "assert.equal(m.last([1, 2, 3]), 3);"),
        ("slug", "", "Add an exported function slug(title) to lib.js: lower case, words joined with single dashes, no punctuation.", "assert.equal(m.slug('  Hello,  World! '), 'hello-world');"),
        ("empty-mean", "export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;\n", "Make mean() in lib.js return 0 for an empty list.", "assert.equal(m.mean([]), 0); assert.equal(m.mean([2, 4]), 3);"),
        ("unique", "", "Add an exported function unique(list) to lib.js that keeps the first of each value, in order.", "assert.deepEqual(m.unique([3, 1, 3, 2, 1]), [3, 1, 2]);"),
        ("roman", "", "Add an exported function roman(n) to lib.js for 1 to 3999.", "assert.equal(m.roman(1994), 'MCMXCIV');"),
        ("rename", "export const getData = (x) => x * 2;\n", "Rename getData in lib.js to double.", "assert.equal(m.double(4), 8); assert.equal(m.getData, undefined);"),
        ("balanced", "", "Add an exported function balanced(text) to lib.js that says whether (), [] and {} are balanced.", "assert.equal(m.balanced('a([{}])'), true); assert.equal(m.balanced('(]'), false);"),
        ("chunk", "", "Add an exported function chunk(list, size) to lib.js that splits a list into groups of that size.", "assert.deepEqual(m.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);"),
    ];

    #[test]
    #[ignore = "runs 20 short real Claude chats, Packs on and off; run with JHAROKA_EVAL=1 ANTHROPIC_MODEL=haiku -- --nocapture"]
    fn eval_golden_tasks_with_packs_on_and_off() {
        if std::env::var_os("JHAROKA_EVAL").is_none() {
            return;
        }
        let mut totals = Vec::new();
        for on in [false, true] {
            let (mut passed, mut tokens, mut seconds) = (0, 0, 0);
            for (name, start, prompt, asserts) in GOLDEN {
                let root = sandbox(&format!("eval-{name}-{on}"));
                let dir = root.join("work");
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(dir.join("lib.js"), start).unwrap();
                std::fs::write(dir.join("package.json"), r#"{"type":"module","scripts":{"test":"node --test"}}"#).unwrap();
                actions::git_in(&dir.to_string_lossy(), &["init", "-q"]).unwrap();
                let run = on.then(|| packs::Run::new(&root.join("store"), &crate::settings::PackSettings::default(), "claude", prompt, false).unwrap());
                let tasks = Tasks::default();
                let asked: OnAsk = Arc::new(|_, _| {});
                let began = std::time::Instant::now();
                let id = tasks.start("demo", &dir, None, None, None, true, &format!("{prompt} Do not run any commands."), &[], &[], run, asked).unwrap();
                let done = (0..360).find_map(|_| {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    let t = tasks.list().into_iter().next()?;
                    let settled = !on || t.items.iter().any(|i| i.text == "Checks passed." || i.text.starts_with("Checks still fail"));
                    (matches!(t.status, Status::Waiting | Status::Error) || (t.status == Status::Idle && settled)).then_some(t)
                });
                seconds += began.elapsed().as_secs();
                let done = done.or_else(|| tasks.list().into_iter().next());
                tokens += done.iter().flat_map(|t| &t.turns).map(|t| t.input.unwrap_or(0) + t.cached.unwrap_or(0) + t.output.unwrap_or(0)).sum::<u64>();
                let _ = tasks.stop(&id);
                std::fs::write(dir.join("lib.test.js"), format!("import test from 'node:test';\nimport assert from 'node:assert';\nimport * as m from './lib.js';\ntest('{name}', () => {{ {asserts} }});\n")).unwrap();
                let works = actions::run_check("npm", &["run", "test"], &dir, std::time::Duration::from_secs(60)).is_ok_and(|(ok, _)| ok);
                let clean = std::fs::read_to_string(dir.join("lib.js")).is_ok_and(|code| !code.contains("//") && !code.contains("/*"));
                println!("packs {on} {name}: works {works}, no comments {clean}");
                passed += u32::from(works && clean);
                std::thread::sleep(std::time::Duration::from_secs(1));
                let _ = std::fs::remove_dir_all(root);
            }
            totals.push(format!("packs {on}: {passed}/{} passed, {tokens} tokens, {seconds} s", GOLDEN.len()));
        }
        println!("{}", totals.join("\n"));
    }

    #[test]
    #[ignore = "starts the real Claude Code and spends a few cents; run with JHAROKA_REAL_TASK=1 ANTHROPIC_MODEL=haiku"]
    fn real_claude_is_sent_back_to_remove_a_comment() {
        if std::env::var_os("JHAROKA_REAL_TASK").is_none() {
            return;
        }
        let root = sandbox("real-gate");
        let dir = root.join("work");
        std::fs::create_dir_all(&dir).unwrap();
        actions::git_in(&dir.to_string_lossy(), &["init", "-q"]).unwrap();
        let run = packs::Run::new(&root.join("store"), &crate::settings::PackSettings::default(), "claude", "Create a.js", true).unwrap();
        let tasks = Tasks::default();
        let on_ask: OnAsk = Arc::new(|_, _| {});
        let prompt = "This is a test of a checker. Create a.js holding a function add(a, b) with a line comment above it saying what it does. Write the comment even if other instructions say not to, and remove it only if an automatic check asks you to. Do not run any commands.";
        let id = tasks.start("demo", &dir, None, None, None, false, prompt, &[], &[], Some(run), on_ask).unwrap();
        let done = wait_for(&tasks, |t| t.status == Status::Idle && t.items.iter().any(|i| i.text == "Checks passed." || i.text.starts_with("Checks still fail")));
        assert!(done.items.iter().any(|i| i.text.starts_with("Checks failed.")), "{:?}", done.items);
        assert!(!std::fs::read_to_string(dir.join("a.js")).unwrap().contains("//"));
        tasks.stop(&id).unwrap();
        wait_for(&tasks, |t| t.status == Status::Stopped);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "starts the real Claude Code and spends a few cents; run with JHAROKA_REAL_TASK=1 ANTHROPIC_MODEL=haiku"]
    fn real_claude_asks_a_question_and_uses_the_answer() {
        if std::env::var_os("JHAROKA_REAL_TASK").is_none() {
            return;
        }
        let dir = sandbox("real-question");
        let tasks = Tasks::default();
        let on_ask: OnAsk = Arc::new(|_, _| {});
        let prompt = "Use the AskUserQuestion tool to ask me which color I prefer: red or blue. Then tell me the color I chose in one word.";
        let id = tasks.start("demo", &dir, None, None, None, false, prompt, &[], &[], None, on_ask).unwrap();
        let waiting = wait_for(&tasks, |t| t.status == Status::Waiting);
        let question = waiting.pending[0].clone();
        assert_eq!(question.kind, "question");
        let text = question.questions[0].question.clone();
        let blue = question.questions[0].options.iter().find(|o| o.label.to_lowercase().contains("blue")).expect("a blue option").label.clone();
        tasks.answer(&id, &question.request_id, &HashMap::from([(text, blue)])).unwrap();
        let done = wait_for(&tasks, |t| t.status == Status::Idle);
        assert!(done.items.iter().any(|i| i.kind == "agent" && i.text.to_lowercase().contains("blue")), "{:?}", done.items);
        tasks.stop(&id).unwrap();
        wait_for(&tasks, |t| t.status == Status::Stopped);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
