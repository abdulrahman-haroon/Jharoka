use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, Lines, Write};
use std::sync::{Arc, Mutex};

const PROTOCOL: u64 = 1;
const METHOD_NOT_FOUND: i64 = -32601;
const AUTH_REQUIRED: i64 = -32000;
const MAX_TOOLS: usize = 400;
const QUIET_UPDATES: [&str; 6] = ["user_message_chunk", "agent_thought_chunk", "session_info_update", "plan_removed", "config_option_update", "current_mode_update"];

#[derive(Debug, Clone, PartialEq)]
struct Choice {
    id: String,
    kind: String,
}

#[derive(Debug, Default, PartialEq)]
pub struct Step {
    pub to_agent: Vec<String>,
    pub to_task: Vec<String>,
}

pub struct Bridge {
    cwd: String,
    resume: Option<String>,
    loading: bool,
    next: u64,
    init_id: u64,
    session_request: Option<u64>,
    prompts: HashSet<u64>,
    session: Option<String>,
    queued: Vec<String>,
    asked: HashMap<String, (Value, Vec<Choice>)>,
    tools: HashMap<String, Value>,
    announced: HashSet<String>,
    noted: HashSet<String>,
    text: String,
    messages: u64,
    requests: u64,
}

fn request(id: u64, method: &str, params: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string()
}

fn assistant(id: u64, blocks: Vec<Value>) -> String {
    json!({ "type": "assistant", "message": { "id": format!("acp-m{id}"), "content": blocks } }).to_string()
}

fn first_path(tool: &Value) -> Option<&str> {
    tool["locations"].as_array()?.first()?["path"].as_str()
}

fn path_count(tool: &Value) -> usize {
    tool["locations"].as_array().map_or(0, |l| l.iter().filter(|p| p["path"].is_string()).count())
}

fn merge(into: &mut Value, from: &Value) {
    let (Some(a), Some(b)) = (into.as_object_mut(), from.as_object()) else { return };
    for (k, v) in b {
        if !v.is_null() {
            a.insert(k.clone(), v.clone());
        }
    }
}

pub fn claude_tool(tool: &Value) -> (String, Value) {
    let title = tool["title"].as_str().unwrap_or("");
    let kind = tool["kind"].as_str().unwrap_or("other");
    match kind {
        "edit" if path_count(tool) == 1 => ("Edit".into(), json!({ "file_path": first_path(tool).unwrap_or("") })),
        "execute" => {
            let raw = &tool["rawInput"];
            let command = raw["command"].as_str().or_else(|| raw["cmd"].as_str()).or_else(|| raw.as_str()).unwrap_or(title);
            ("Bash".into(), json!({ "command": command }))
        }
        "read" => ("Read".into(), json!({ "file_path": first_path(tool).unwrap_or("") })),
        _ => {
            let paths: Vec<&str> = tool["locations"].as_array().into_iter().flatten().filter_map(|p| p["path"].as_str()).collect();
            let name: String = if kind == "other" { "Tool".into() } else { kind.chars().next().map(|c| c.to_uppercase().collect::<String>() + &kind[1..]).unwrap_or_default() };
            (name, json!({ "title": title, "paths": paths, "details": tool["rawInput"] }))
        }
    }
}

impl Bridge {
    pub fn new(cwd: &str, resume: Option<&str>) -> (Bridge, String) {
        let bridge = Bridge {
            cwd: cwd.to_string(),
            resume: resume.map(String::from),
            loading: false,
            next: 1,
            init_id: 0,
            session_request: None,
            prompts: HashSet::new(),
            session: None,
            queued: Vec::new(),
            asked: HashMap::new(),
            tools: HashMap::new(),
            announced: HashSet::new(),
            noted: HashSet::new(),
            text: String::new(),
            messages: 0,
            requests: 0,
        };
        let params = json!({ "protocolVersion": PROTOCOL, "clientCapabilities": {}, "clientInfo": { "name": "jharoka", "title": "Jharoka", "version": env!("CARGO_PKG_VERSION") } });
        (bridge, request(0, "initialize", params))
    }

    fn id(&mut self) -> u64 {
        self.next += 1;
        self.next
    }

    fn flush_text(&mut self, step: &mut Step) {
        let text = std::mem::take(&mut self.text);
        if !text.trim().is_empty() {
            self.messages += 1;
            step.to_task.push(assistant(self.messages, vec![json!({ "type": "text", "text": text })]));
        }
    }

    fn send_prompt(&mut self, text: &str, step: &mut Step) {
        let Some(session) = self.session.clone() else { return };
        let id = self.id();
        self.prompts.insert(id);
        step.to_agent.push(request(id, "session/prompt", json!({ "sessionId": session, "prompt": [{ "type": "text", "text": text }] })));
    }

    fn announce(&mut self, tool_id: &str, step: &mut Step) {
        if tool_id.is_empty() || !self.announced.insert(tool_id.to_string()) {
            return;
        }
        let (name, input) = claude_tool(self.tools.get(tool_id).unwrap_or(&Value::Null));
        self.messages += 1;
        step.to_task.push(assistant(self.messages, vec![json!({ "type": "tool_use", "id": tool_id, "name": name, "input": input })]));
    }

    fn remember(&mut self, tool: &Value) -> String {
        let id = tool["toolCallId"].as_str().unwrap_or("").to_string();
        if !id.is_empty() {
            if self.tools.len() >= MAX_TOOLS && !self.tools.contains_key(&id) {
                self.tools.clear();
            }
            merge(self.tools.entry(id.clone()).or_insert_with(|| json!({})), tool);
        }
        id
    }

    fn update(&mut self, update: &Value, step: &mut Step) {
        if self.loading {
            return;
        }
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                if update["content"]["type"] == "text" {
                    self.text.push_str(update["content"]["text"].as_str().unwrap_or(""));
                }
            }
            Some("tool_call") => {
                self.flush_text(step);
                let id = self.remember(update);
                self.announce(&id, step);
            }
            Some("tool_call_update") => {
                let id = self.remember(update);
                let output: Vec<&str> = update["content"].as_array().into_iter().flatten().filter_map(|c| c["content"]["text"].as_str()).collect();
                if !id.is_empty() && !output.is_empty() && matches!(update["status"].as_str(), Some("completed" | "failed")) {
                    step.to_task.push(json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": output.join("\n") }] } }).to_string());
                }
            }
            Some("plan") => {
                let todos: Vec<Value> = update["entries"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| {
                        let content = e["content"].as_str()?;
                        let status = match e["status"].as_str() {
                            Some("in_progress") => "in_progress",
                            Some("completed") => "completed",
                            _ => "pending",
                        };
                        Some(json!({ "content": content, "status": status, "activeForm": content }))
                    })
                    .collect();
                if !todos.is_empty() {
                    self.flush_text(step);
                    self.messages += 1;
                    step.to_task.push(assistant(self.messages, vec![json!({ "type": "tool_use", "id": format!("acp-plan-{}", self.messages), "name": "TodoWrite", "input": { "todos": todos } })]));
                }
            }
            Some("usage_update") => {
                if let (Some(used), Some(size)) = (update["used"].as_u64(), update["size"].as_u64().filter(|s| *s > 0)) {
                    step.to_task.push(json!({ "type": "system", "subtype": "context", "used": used, "size": size }).to_string());
                }
            }
            Some("available_commands_update") => {
                step.to_task.push(json!({ "type": "control_response", "response": { "response": { "commands": update["availableCommands"] } } }).to_string());
            }
            Some(other) if !QUIET_UPDATES.contains(&other) && self.noted.insert(other.to_string()) => {
                self.flush_text(step);
                self.messages += 1;
                step.to_task.push(assistant(self.messages, vec![json!({ "type": format!("update: {other}") })]));
            }
            _ => {}
        }
    }

    fn ask(&mut self, id: &Value, params: &Value, step: &mut Step) {
        self.flush_text(step);
        let tool_id = self.remember(&params["toolCall"]);
        let choices: Vec<Choice> = params["options"].as_array().into_iter().flatten().filter_map(|o| Some(Choice { id: o["optionId"].as_str()?.to_string(), kind: o["kind"].as_str().unwrap_or("").to_string() })).collect();
        let tool = self.tools.get(&tool_id).cloned().unwrap_or_else(|| params["toolCall"].clone());
        let (name, input) = claude_tool(&tool);
        self.requests += 1;
        let rid = format!("acp-{}", self.requests);
        self.asked.insert(rid.clone(), (id.clone(), choices));
        step.to_task.push(json!({ "type": "control_request", "request_id": rid, "request": { "subtype": "can_use_tool", "tool_name": name, "input": input, "tool_use_id": tool_id } }).to_string());
    }

    fn finish_turn(&mut self, response: &Value, step: &mut Step) {
        self.flush_text(step);
        let failed = response.get("error").map(|e| {
            if e["code"].as_i64() == Some(AUTH_REQUIRED) {
                "Copilot needs you to sign in. Open Settings, Agents and hooks, Start chats from Jharoka, and use Set up Copilot.".to_string()
            } else {
                e["message"].as_str().unwrap_or("Copilot reported an error.").chars().take(300).collect()
            }
        });
        let session = self.session.clone().unwrap_or_default();
        if response["result"]["stopReason"] == "cancelled" {
            step.to_task.push(json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "session_id": session }).to_string());
            return;
        }
        step.to_task.push(json!({ "type": "result", "subtype": if failed.is_some() { "error" } else { "success" }, "is_error": failed.is_some(), "result": failed.unwrap_or_default(), "session_id": session }).to_string());
    }

    fn agent_line(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(v) = serde_json::from_str::<Value>(line) else { return step };
        if let Some(method) = v["method"].as_str() {
            match (method, v.get("id")) {
                ("session/update", None) => self.update(&v["params"]["update"], &mut step),
                ("session/request_permission", Some(id)) => self.ask(id, &v["params"], &mut step),
                (_, Some(id)) => step.to_agent.push(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": METHOD_NOT_FOUND, "message": "Not supported by this client." } }).to_string()),
                _ => {}
            }
            return step;
        }
        let Some(id) = v["id"].as_u64() else { return step };
        if id == self.init_id {
            if v.get("error").is_some() {
                self.finish_turn(&v, &mut step);
                return step;
            }
            let next = self.id();
            self.session_request = Some(next);
            match self.resume.clone() {
                Some(old) if v["result"]["agentCapabilities"]["loadSession"] == true => {
                    self.loading = true;
                    step.to_agent.push(request(next, "session/load", json!({ "sessionId": old, "cwd": self.cwd, "mcpServers": [] })));
                }
                Some(_) => {
                    let refusal = json!({ "error": { "code": 0, "message": "This version of Copilot can't continue an earlier conversation. Start a new task instead." } });
                    self.finish_turn(&refusal, &mut step);
                }
                None => step.to_agent.push(request(next, "session/new", json!({ "cwd": self.cwd, "mcpServers": [] }))),
            }
        } else if self.session_request == Some(id) {
            self.loading = false;
            let session = match (&self.resume, v["result"]["sessionId"].as_str()) {
                (Some(old), _) if v.get("error").is_none() => old.clone(),
                (None, Some(new)) => new.to_string(),
                _ => {
                    self.finish_turn(&v, &mut step);
                    return step;
                }
            };
            self.session = Some(session.clone());
            step.to_task.push(json!({ "type": "system", "subtype": "init", "session_id": session, "model": "copilot" }).to_string());
            for text in std::mem::take(&mut self.queued) {
                self.send_prompt(&text, &mut step);
            }
        } else if self.prompts.remove(&id) {
            if self.queued.is_empty() {
                self.finish_turn(&v, &mut step);
            } else {
                self.flush_text(&mut step);
                for text in std::mem::take(&mut self.queued) {
                    self.send_prompt(&text, &mut step);
                }
            }
        }
        step
    }

    fn task_line(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(v) = serde_json::from_str::<Value>(line) else { return step };
        match v["type"].as_str() {
            Some("user") => {
                let content = &v["message"]["content"];
                let text = content.as_str().map(String::from).unwrap_or_else(|| content.as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"));
                let command = text.strip_prefix('/').and_then(|t| t.split_whitespace().next());
                let text = if command.is_some_and(|c| crate::workspace::APPROVAL_COMMANDS.contains(&c)) { text[1..].to_string() } else { text };
                if self.session.is_none() {
                    self.queued.push(text);
                } else if self.prompts.is_empty() {
                    self.send_prompt(&text, &mut step);
                } else {
                    self.queued.push(text);
                    self.stop_turn(&mut step);
                }
            }
            Some("control_response") => {
                let response = &v["response"];
                let Some(rid) = response["request_id"].as_str() else { return step };
                let Some((id, choices)) = self.asked.remove(rid) else { return step };
                let allow = response["response"]["behavior"] == "allow";
                step.to_agent.push(permission_reply(&id, &choices, allow));
            }
            Some("control_request") if v["request"]["subtype"] == "interrupt" => self.stop_turn(&mut step),
            _ => {}
        }
        step
    }

    fn stop_turn(&mut self, step: &mut Step) {
        for (_, (id, _)) in self.asked.drain() {
            step.to_agent.push(permission_reply(&id, &[], false));
        }
        step.to_agent.extend(self.cancel());
    }

    pub fn cancel(&self) -> Option<String> {
        self.session.as_ref().map(|s| json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": s } }).to_string())
    }
}

impl Protocol for Bridge {
    fn from_agent(&mut self, line: &str) -> Step {
        self.agent_line(line)
    }

    fn from_task(&mut self, line: &str) -> Step {
        self.task_line(line)
    }
}

fn permission_reply(id: &Value, choices: &[Choice], allow: bool) -> String {
    let wanted = if allow { "allow_once" } else { "reject_once" };
    let outcome = choices.iter().find(|c| c.kind == wanted).map_or_else(|| json!({ "outcome": "cancelled" }), |c| json!({ "outcome": "selected", "optionId": c.id }));
    json!({ "jsonrpc": "2.0", "id": id, "result": { "outcome": outcome } }).to_string()
}

pub trait Protocol: Send + 'static {
    fn from_agent(&mut self, line: &str) -> Step;
    fn from_task(&mut self, line: &str) -> Step;
}

pub type Shared<P> = Arc<Mutex<P>>;

fn send<W: Write>(raw: &Mutex<W>, lines: &[String]) -> std::io::Result<()> {
    let mut raw = raw.lock().map_err(|e| std::io::Error::other(e.to_string()))?;
    for line in lines {
        raw.write_all(format!("{line}\n").as_bytes())?;
    }
    raw.flush()
}

pub struct Translator<P: Protocol, W: Write> {
    raw: Arc<Mutex<W>>,
    bridge: Shared<P>,
    buffer: Vec<u8>,
}

impl<P: Protocol, W: Write> Translator<P, W> {
    pub fn new(raw: Arc<Mutex<W>>, bridge: Shared<P>) -> Self {
        Translator { raw, bridge, buffer: Vec::new() }
    }
}

impl<P: Protocol, W: Write> Write for Translator<P, W> {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.buffer.extend_from_slice(data);
        while let Some(end) = self.buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=end).collect();
            let text = String::from_utf8_lossy(&line[..line.len() - 1]).into_owned();
            let step = self.bridge.lock().map_err(|e| std::io::Error::other(e.to_string()))?.from_task(&text);
            send(&self.raw, &step.to_agent)?;
        }
        Ok(data.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.raw.lock().map_err(|e| std::io::Error::other(e.to_string()))?.flush()
    }
}

pub struct Feed<P: Protocol, R: BufRead, W: Write> {
    source: Lines<R>,
    raw: Arc<Mutex<W>>,
    bridge: Shared<P>,
    ready: VecDeque<String>,
}

impl<P: Protocol, R: BufRead, W: Write> Feed<P, R, W> {
    pub fn new(source: R, raw: Arc<Mutex<W>>, bridge: Shared<P>) -> Self {
        Feed { source: source.lines(), raw, bridge, ready: VecDeque::new() }
    }
}

impl<P: Protocol, R: BufRead, W: Write> Iterator for Feed<P, R, W> {
    type Item = String;

    fn next(&mut self) -> Option<String> {
        loop {
            if let Some(line) = self.ready.pop_front() {
                return Some(line);
            }
            let line = self.source.next()?.ok()?;
            let step = self.bridge.lock().ok()?.from_agent(&line);
            send(&self.raw, &step.to_agent).ok()?;
            self.ready.extend(step.to_task);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(lines: &[String]) -> Vec<Value> {
        lines.iter().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    fn ready(cwd: &str) -> Bridge {
        let (mut b, first) = Bridge::new(cwd, None);
        assert_eq!(serde_json::from_str::<Value>(&first).unwrap()["method"], "initialize");
        let step = b.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":1,"agentCapabilities":{}}}"#);
        assert_eq!(parse(&step.to_agent)[0]["method"], "session/new");
        b.from_agent(r#"{"jsonrpc":"2.0","id":2,"result":{"sessionId":"sess-1"}}"#);
        b
    }

    #[test]
    fn a_message_sent_during_a_turn_stops_it_and_goes_next() {
        let (mut b, _) = Bridge::new("/w", None);
        b.session = Some("s".into());
        let user = |text: &str| json!({ "type": "user", "message": { "content": text } }).to_string();
        let first = b.from_task(&user("one")).to_agent;
        let stop = b.from_task(&user("two")).to_agent;
        assert!(stop[0].contains("session/cancel"));
        let id = serde_json::from_str::<Value>(&first[0]).unwrap()["id"].clone();
        let after = b.from_agent(&json!({ "jsonrpc": "2.0", "id": id, "result": { "stopReason": "cancelled" } }).to_string());
        assert!(after.to_task.is_empty() && after.to_agent[0].contains("session/prompt") && after.to_agent[0].contains("two"));
    }

    #[test]
    fn the_handshake_waits_for_the_session_before_sending_the_first_prompt() {
        let (mut b, _) = Bridge::new("/work/app", None);
        let user = r#"{"type":"user","message":{"role":"user","content":"hello"}}"#;
        assert_eq!(b.from_task(user), Step::default());
        let step = b.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":1}}"#);
        let new = &parse(&step.to_agent)[0];
        assert_eq!((new["method"].as_str(), new["params"]["cwd"].as_str(), new["params"]["mcpServers"].as_array().map(Vec::len)), (Some("session/new"), Some("/work/app"), Some(0)));
        let step = b.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{},"result":{{"sessionId":"sess-1"}}}}"#, new["id"]));
        let sent = parse(&step.to_agent);
        assert_eq!((sent[0]["method"].as_str(), sent[0]["params"]["sessionId"].as_str(), sent[0]["params"]["prompt"][0]["text"].as_str()), (Some("session/prompt"), Some("sess-1"), Some("hello")));
        let init = &parse(&step.to_task)[0];
        assert_eq!((init["type"].as_str(), init["session_id"].as_str()), (Some("system"), Some("sess-1")));
    }

    #[test]
    fn message_chunks_become_one_message_and_a_finished_turn_becomes_a_result() {
        let mut b = ready("/w");
        b.from_task(r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"go"},{"type":"image","source":{}}]}}"#);
        let prompt_id = b.prompts.iter().copied().next().unwrap();
        for chunk in ["Hel", "lo ", "there"] {
            let step = b.from_agent(&json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": "sess-1", "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": chunk } } } }).to_string());
            assert!(step.to_task.is_empty());
        }
        let step = b.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{prompt_id},"result":{{"stopReason":"end_turn"}}}}"#));
        let out = parse(&step.to_task);
        assert_eq!(out[0]["message"]["content"][0]["text"], "Hello there");
        assert_eq!((out[1]["type"].as_str(), out[1]["is_error"].as_bool(), out[1]["session_id"].as_str()), (Some("result"), Some(false), Some("sess-1")));
        let failed = b.from_task(r#"{"type":"user","message":{"role":"user","content":"again"}}"#);
        let id2 = parse(&failed.to_agent)[0]["id"].clone();
        let step = b.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{id2},"error":{{"code":-1,"message":"No quota"}}}}"#));
        let out = parse(&step.to_task);
        assert_eq!((out[0]["is_error"].as_bool(), out[0]["result"].as_str()), (Some(true), Some("No quota")));
    }

    #[test]
    fn a_permission_request_waits_for_the_task_and_is_answered_with_the_matching_option() {
        let mut b = ready("/w");
        b.from_agent(&json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "tool_call", "toolCallId": "t1", "title": "Run tests", "kind": "execute", "status": "pending", "rawInput": { "command": "npm test" } } } }).to_string());
        let ask = json!({ "jsonrpc": "2.0", "id": 77, "method": "session/request_permission", "params": { "sessionId": "sess-1", "toolCall": { "toolCallId": "t1" }, "options": [{ "optionId": "yes-always", "name": "Always", "kind": "allow_always" }, { "optionId": "yes", "name": "Yes", "kind": "allow_once" }, { "optionId": "no", "name": "No", "kind": "reject_once" }] } });
        let step = b.from_agent(&ask.to_string());
        assert!(step.to_agent.is_empty());
        let req = &parse(&step.to_task)[0];
        assert_eq!((req["type"].as_str(), req["request"]["tool_name"].as_str(), req["request"]["input"]["command"].as_str()), (Some("control_request"), Some("Bash"), Some("npm test")));
        let rid = req["request_id"].as_str().unwrap().to_string();
        let allow = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": rid, "response": { "behavior": "allow" } } }).to_string();
        let reply = &parse(&b.from_task(&allow).to_agent)[0];
        assert_eq!((reply["id"].as_u64(), reply["result"]["outcome"]["outcome"].as_str(), reply["result"]["outcome"]["optionId"].as_str()), (Some(77), Some("selected"), Some("yes")));
        assert!(b.from_task(&allow).to_agent.is_empty());
    }

    #[test]
    fn a_denial_picks_reject_once_and_never_an_always_option() {
        let mut b = ready("/w");
        let ask = |id: u64, options: Value| json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": { "toolCall": { "toolCallId": format!("t{id}"), "title": "Do it", "kind": "other" }, "options": options } }).to_string();
        let reply_for = |b: &mut Bridge, id: u64, options: Value, behavior: &str| {
            let step = b.from_agent(&ask(id, options));
            let rid = parse(&step.to_task)[0]["request_id"].as_str().unwrap().to_string();
            let line = json!({ "type": "control_response", "response": { "request_id": rid, "response": { "behavior": behavior } } }).to_string();
            parse(&b.from_task(&line).to_agent).remove(0)
        };
        let both = json!([{ "optionId": "a", "kind": "allow_always" }, { "optionId": "r", "kind": "reject_always" }, { "optionId": "o", "kind": "reject_once" }]);
        assert_eq!(reply_for(&mut b, 1, both.clone(), "deny")["result"]["outcome"]["optionId"], "o");
        assert_eq!(reply_for(&mut b, 2, both, "allow")["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(reply_for(&mut b, 3, json!([]), "deny")["result"]["outcome"]["outcome"], "cancelled");
    }

    #[test]
    fn tools_map_to_the_names_the_permission_policy_knows() {
        let edit = |paths: Vec<&str>| claude_tool(&json!({ "kind": "edit", "title": "Edit", "locations": paths.iter().map(|p| json!({ "path": p })).collect::<Vec<_>>() }));
        assert_eq!(edit(vec!["/w/a.txt"]), ("Edit".into(), json!({ "file_path": "/w/a.txt" })));
        assert_eq!(edit(vec!["/w/a.txt", "/w/b.txt"]).0, "Edit");
        assert_eq!(edit(vec![]).0, "Edit");
        assert_eq!(claude_tool(&json!({ "kind": "delete", "locations": [{ "path": "/w/a" }] })).0, "Delete");
        assert_eq!(claude_tool(&json!({ "kind": "fetch", "title": "Get a page", "rawInput": { "url": "https://example.com" } })).0, "Fetch");
        assert_eq!(claude_tool(&json!({ "title": "Mystery" })).0, "Tool");
        assert_eq!(claude_tool(&json!({ "kind": "execute", "title": "ls", "rawInput": { "command": "ls -la" } })).1["command"], "ls -la");
        assert_eq!(claude_tool(&json!({ "kind": "execute", "title": "Run ls" })).1["command"], "Run ls");
    }

    #[test]
    fn only_a_single_file_edit_is_ever_named_like_an_automatic_edit() {
        let multi = claude_tool(&json!({ "kind": "edit", "locations": [{ "path": "/w/a" }, { "path": "/w/b" }] }));
        assert!(crate::policy::edit_target(&multi.1).is_none());
        let none = claude_tool(&json!({ "kind": "edit" }));
        assert!(crate::policy::edit_target(&none.1).is_none());
    }

    #[test]
    fn plans_and_tools_show_up_and_unknown_requests_are_refused() {
        let mut b = ready("/w");
        let plan = b.from_agent(&json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "plan", "entries": [{ "content": "Read", "priority": "high", "status": "completed" }, { "content": "Write", "priority": "high", "status": "weird" }] } } }).to_string());
        let todo = &parse(&plan.to_task)[0]["message"]["content"][0];
        assert_eq!((todo["name"].as_str(), todo["input"]["todos"][1]["status"].as_str()), (Some("TodoWrite"), Some("pending")));
        let tool = json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "tool_call", "toolCallId": "x", "title": "Read it", "kind": "read", "locations": [{ "path": "/w/a" }] } } }).to_string();
        assert_eq!(b.from_agent(&tool).to_task.len(), 1);
        assert!(b.from_agent(&tool).to_task.is_empty());
        let fs = b.from_agent(r#"{"jsonrpc":"2.0","id":9,"method":"fs/write_text_file","params":{"path":"/etc/x","content":"y"}}"#);
        let refused = &parse(&fs.to_agent)[0];
        assert_eq!((refused["id"].as_u64(), refused["error"]["code"].as_i64()), (Some(9), Some(-32601)));
        assert_eq!(b.from_agent("not json"), Step::default());
        assert_eq!(b.from_agent(r#"{"jsonrpc":"2.0","method":"something/new","params":{}}"#), Step::default());
        assert!(b.cancel().unwrap().contains("session/cancel"));
    }

    #[test]
    fn the_streams_translate_in_both_directions_over_plain_pipes() {
        let raw = Arc::new(Mutex::new(Vec::<u8>::new()));
        let (bridge, init) = Bridge::new("/w", None);
        let bridge: Shared<Bridge> = Arc::new(Mutex::new(bridge));
        raw.lock().unwrap().extend_from_slice(format!("{init}\n").as_bytes());
        let mut out = Translator::new(raw.clone(), bridge.clone());
        out.write_all(b"{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n").unwrap();
        let incoming = "{\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{}}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"sessionId\":\"s9\"}}\n";
        let seen: Vec<String> = Feed::new(std::io::Cursor::new(incoming), raw.clone(), bridge).collect();
        assert_eq!(seen.len(), 1);
        assert_eq!(serde_json::from_str::<Value>(&seen[0]).unwrap()["session_id"], "s9");
        let sent = String::from_utf8(raw.lock().unwrap().clone()).unwrap();
        let methods: Vec<String> = sent.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()["method"].as_str().unwrap().to_string()).collect();
        assert_eq!(methods, ["initialize", "session/new", "session/prompt"]);
        out.write_all(b"{\"type\":\"user\",\"mess").unwrap();
        assert_eq!(raw.lock().unwrap().len(), sent.len());
    }

    #[test]
    fn new_kinds_of_updates_are_shown_once_and_commands_reach_the_composer() {
        let mut b = ready("/w");
        let update = |u: Value| json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": u } }).to_string();
        let first = b.from_agent(&update(json!({ "sessionUpdate": "brand_new_thing", "x": 1 })));
        assert_eq!(parse(&first.to_task)[0]["message"]["content"][0]["type"], "update: brand_new_thing");
        assert!(b.from_agent(&update(json!({ "sessionUpdate": "brand_new_thing" }))).to_task.is_empty());
        assert!(b.from_agent(&update(json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "hmm" } }))).to_task.is_empty());
        let cmds = b.from_agent(&update(json!({ "sessionUpdate": "available_commands_update", "availableCommands": [{ "name": "context", "description": "x" }, { "name": "compact" }] })));
        let line = &parse(&cmds.to_task)[0];
        assert_eq!(line["response"]["response"]["commands"][1]["name"], "compact");
    }

    #[test]
    fn a_missing_sign_in_is_explained_in_plain_words() {
        let (mut b, _) = Bridge::new("/w", None);
        b.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{}}"#);
        let step = b.from_agent(r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"auth_required"}}"#);
        let result = &parse(&step.to_task)[0];
        assert_eq!(result["is_error"], true);
        assert!(result["result"].as_str().unwrap().contains("sign in"));
    }

    #[test]
    fn continuing_an_earlier_conversation_loads_it_quietly_and_then_prompts() {
        let (mut b, first) = Bridge::new("/w", Some("old-session"));
        assert_eq!(serde_json::from_str::<Value>(&first).unwrap()["method"], "initialize");
        b.from_task(r#"{"type":"user","message":{"role":"user","content":"carry on"}}"#);
        let step = b.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{"agentCapabilities":{"loadSession":true}}}"#);
        let load = &parse(&step.to_agent)[0];
        assert_eq!((load["method"].as_str(), load["params"]["sessionId"].as_str()), (Some("session/load"), Some("old-session")));
        let replay = json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "OLD HISTORY" } } } }).to_string();
        assert_eq!(b.from_agent(&replay), Step::default());
        let done = b.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{},"result":{{}}}}"#, load["id"]));
        let sent = parse(&done.to_agent);
        assert_eq!((sent[0]["method"].as_str(), sent[0]["params"]["sessionId"].as_str(), sent[0]["params"]["prompt"][0]["text"].as_str()), (Some("session/prompt"), Some("old-session"), Some("carry on")));
        assert_eq!(parse(&done.to_task)[0]["session_id"], "old-session");
        let pid = sent[0]["id"].as_u64().unwrap();
        b.from_agent(&json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Sure." } } } }).to_string());
        let end = b.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{pid},"result":{{"stopReason":"end_turn"}}}}"#));
        assert_eq!(parse(&end.to_task)[0]["message"]["content"][0]["text"], "Sure.");
    }

    #[test]
    fn an_agent_that_cannot_load_sessions_is_never_silently_replaced_by_a_new_one() {
        let (mut b, _) = Bridge::new("/w", Some("old"));
        let step = b.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{"agentCapabilities":{}}}"#);
        assert!(step.to_agent.is_empty());
        let result = &parse(&step.to_task)[0];
        assert_eq!((result["is_error"].as_bool(), result["result"].as_str().unwrap().contains("can't continue")), (Some(true), true));
        let (mut failing, _) = Bridge::new("/w", Some("old"));
        let load = parse(&failing.from_agent(r#"{"jsonrpc":"2.0","id":0,"result":{"agentCapabilities":{"loadSession":true}}}"#).to_agent).remove(0);
        let failed = failing.from_agent(&format!(r#"{{"jsonrpc":"2.0","id":{},"error":{{"code":-32602,"message":"No such session"}}}}"#, load["id"]));
        assert_eq!(parse(&failed.to_task)[0]["result"], "No such session");
    }

    #[test]
    fn the_context_size_and_chatty_updates_are_handled_without_noise() {
        let mut b = ready("/w");
        let update = |u: Value| json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": u } }).to_string();
        let usage = b.from_agent(&update(json!({ "sessionUpdate": "usage_update", "used": 18310, "size": 922000 })));
        let line = &parse(&usage.to_task)[0];
        assert_eq!((line["subtype"].as_str(), line["used"].as_u64(), line["size"].as_u64()), (Some("context"), Some(18310), Some(922000)));
        assert!(b.from_agent(&update(json!({ "sessionUpdate": "usage_update", "used": 5 }))).to_task.is_empty());
        for quiet in ["config_option_update", "current_mode_update", "session_info_update"] {
            assert!(b.from_agent(&update(json!({ "sessionUpdate": quiet }))).to_task.is_empty());
        }
    }
}
