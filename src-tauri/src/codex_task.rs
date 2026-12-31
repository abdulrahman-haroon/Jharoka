use crate::acp::{Protocol, Step};
use crate::copilot::CopilotModel;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const METHOD_NOT_FOUND: i64 = -32601;
const MAX_ITEMS: usize = 400;

pub struct Bridge {
    cwd: String,
    resume: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    next: u64,
    thread_request: Option<u64>,
    turns: HashSet<u64>,
    thread: Option<String>,
    turn: Option<String>,
    steers: HashMap<u64, Vec<Value>>,
    skills: HashMap<String, String>,
    skills_request: Option<u64>,
    queued: Vec<Vec<Value>>,
    asked: HashMap<String, Value>,
    changes: HashMap<String, Value>,
    messages: u64,
    requests: u64,
    instructions: Option<String>,
    spent: [u64; 3],
    counted: [u64; 3],
}

pub fn models_of(result: &Value) -> Vec<CopilotModel> {
    let entries = result["data"].as_array().into_iter().flatten().filter(|m| m["hidden"] != true);
    entries
        .filter_map(|m| {
            let id = m["model"].as_str().filter(|id| crate::actions::valid_model_alias(id))?;
            let name = m["displayName"].as_str().unwrap_or(id).chars().take(60).collect();
            let efforts = m["supportedReasoningEfforts"].as_array().into_iter().flatten().filter_map(|e| e["reasoningEffort"].as_str()).filter(|e| crate::actions::EFFORTS.contains(e)).map(String::from).collect();
            Some(CopilotModel { id: id.into(), name, vendor: String::new(), efforts })
        })
        .take(60)
        .collect()
}

fn request(id: u64, method: &str, params: Value) -> String {
    json!({ "id": id, "method": method, "params": params }).to_string()
}

fn input_of(content: &Value) -> Vec<Value> {
    if let Some(text) = content.as_str() {
        return vec![json!({ "type": "text", "text": text })];
    }
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|b| match b["type"].as_str()? {
            "text" => Some(json!({ "type": "text", "text": b["text"].as_str()? })),
            "image" => Some(json!({ "type": "image", "url": format!("data:{};base64,{}", b["source"]["media_type"].as_str()?, b["source"]["data"].as_str()?) })),
            _ => None,
        })
        .collect()
}

fn single_edit(changes: &Value) -> Option<&str> {
    let [only] = changes.as_array()?.as_slice() else { return None };
    let moves = only["kind"]["move_path"].is_string();
    let edits = matches!(only["kind"]["type"].as_str(), Some("add" | "update"));
    only["path"].as_str().filter(|_| edits && !moves)
}

fn paths_of(changes: &Value) -> Vec<&str> {
    changes.as_array().into_iter().flatten().filter_map(|c| c["path"].as_str()).collect()
}

fn tool_of(item: &Value) -> Option<(String, Value)> {
    Some(match item["type"].as_str()? {
        "commandExecution" => ("Bash".into(), json!({ "command": item["command"] })),
        "fileChange" => match single_edit(&item["changes"]) {
            Some(path) => ("Edit".into(), json!({ "file_path": path })),
            None => ("ApplyPatch".into(), json!({ "paths": paths_of(&item["changes"]) })),
        },
        "collabAgentToolCall" if item["tool"] == "spawnAgent" => ("Agent".into(), json!({ "description": item["prompt"].as_str().unwrap_or("sub-agent").lines().next().unwrap_or("sub-agent").chars().take(120).collect::<String>() })),
        "webSearch" => ("WebSearch".into(), json!({ "query": item["query"] })),
        "mcpToolCall" => (format!("mcp__{}__{}", item["server"].as_str().unwrap_or(""), item["tool"].as_str().unwrap_or("")), item["arguments"].clone()),
        _ => return None,
    })
}

impl Bridge {
    pub fn new(cwd: &str, resume: Option<&str>, model: Option<&str>, effort: Option<&str>) -> (Bridge, String) {
        let bridge = Bridge {
            cwd: cwd.to_string(),
            resume: resume.map(String::from),
            model: model.map(String::from),
            effort: effort.map(String::from),
            next: 0,
            thread_request: None,
            turns: HashSet::new(),
            thread: None,
            turn: None,
            steers: HashMap::new(),
            skills: HashMap::new(),
            skills_request: None,
            queued: Vec::new(),
            asked: HashMap::new(),
            changes: HashMap::new(),
            messages: 0,
            requests: 0,
            instructions: None,
            spent: [0; 3],
            counted: [0; 3],
        };
        let params = json!({ "clientInfo": { "name": "jharoka", "title": "Jharoka", "version": env!("CARGO_PKG_VERSION") } });
        (bridge, request(0, "initialize", params))
    }

    pub fn with_instructions(mut self, instructions: String) -> Bridge {
        self.instructions = Some(instructions);
        self
    }

    fn id(&mut self) -> u64 {
        self.next += 1;
        self.next
    }

    fn block(&mut self, block: Value) -> String {
        self.messages += 1;
        json!({ "type": "assistant", "message": { "id": format!("codex-m{}", self.messages), "content": [block] } }).to_string()
    }

    fn finish(&mut self, error: Option<&str>, step: &mut Step) {
        let text: String = error.unwrap_or_default().chars().take(300).collect();
        let mut line = json!({ "type": "result", "subtype": if error.is_some() { "error" } else { "success" }, "is_error": error.is_some(), "result": text, "session_id": self.thread.clone().unwrap_or_default() });
        if self.spent != self.counted {
            let [input, cached, output] = [0, 1, 2].map(|i| self.spent[i].saturating_sub(self.counted[i]));
            line["usage"] = json!({ "input_tokens": input.saturating_sub(cached), "cache_read_input_tokens": cached, "output_tokens": output });
            self.counted = self.spent;
        }
        step.to_task.push(line.to_string());
    }

    fn start_turn(&mut self, input: Vec<Value>, step: &mut Step) {
        let Some(thread) = self.thread.clone() else { return };
        let id = self.id();
        self.turns.insert(id);
        let mut params = json!({ "threadId": thread, "input": input, "approvalPolicy": "on-request", "approvalsReviewer": "user", "sandboxPolicy": { "type": "readOnly" } });
        if let Some(effort) = &self.effort {
            params["effort"] = json!(effort);
        }
        step.to_agent.push(request(id, "turn/start", params));
    }

    fn run_command(&mut self, input: &mut Vec<Value>, step: &mut Step) -> bool {
        let Some(thread) = self.thread.clone() else { return false };
        let Some(text) = input.first().and_then(|i| i["text"].as_str()).map(String::from) else { return false };
        let Some(rest) = text.strip_prefix('/') else { return false };
        let name = rest.split_whitespace().next().unwrap_or("");
        let (method, params) = match name {
            "compact" => ("thread/compact/start", json!({ "threadId": thread })),
            "review" => ("review/start", json!({ "threadId": thread, "target": { "type": "uncommittedChanges" } })),
            _ => {
                if let Some(path) = self.skills.get(name) {
                    input[0]["text"] = json!(format!("${rest}"));
                    input.insert(0, json!({ "type": "skill", "name": name, "path": path }));
                }
                return false;
            }
        };
        let id = self.id();
        self.turns.insert(id);
        step.to_agent.push(request(id, method, params));
        true
    }

    fn open_thread(&mut self, step: &mut Step) {
        let id = self.id();
        self.thread_request = Some(id);
        let mut params = json!({ "cwd": self.cwd, "approvalPolicy": "on-request", "approvalsReviewer": "user", "sandbox": "read-only" });
        if let Some(model) = &self.model {
            params["model"] = json!(model);
        }
        let method = match &self.resume {
            Some(old) => {
                params["threadId"] = json!(old);
                params["excludeTurns"] = json!(true);
                "thread/resume"
            }
            None => "thread/start",
        };
        step.to_agent.push(json!({ "method": "initialized" }).to_string());
        if let Some(instructions) = &self.instructions {
            params["developerInstructions"] = json!(instructions);
        }
        step.to_agent.push(request(id, method, params));
    }

    fn response(&mut self, id: u64, v: &Value, step: &mut Step) {
        let error = v.get("error").map(|e| e["message"].as_str().unwrap_or("Codex reported an error."));
        if id == 0 {
            match error {
                Some(e) => self.finish(Some(e), step),
                None => self.open_thread(step),
            }
        } else if self.thread_request == Some(id) {
            let Some(thread) = v["result"]["thread"]["id"].as_str() else {
                let why = match error {
                    Some(e) if e.contains("already has an active writer") => "This conversation is still open in another program, such as Codex in a terminal or VS Code. Close it there and send again, or use Handoff to carry on in a new chat.",
                    other => other.unwrap_or("Codex didn't open a chat."),
                };
                return self.finish(Some(why), step);
            };
            self.thread = Some(thread.to_string());
            step.to_task.push(json!({ "type": "system", "subtype": "init", "session_id": thread, "model": v["result"]["model"].as_str().unwrap_or("codex") }).to_string());
            for input in std::mem::take(&mut self.queued) {
                self.start_turn(input, step);
            }
            let skills = self.id();
            self.skills_request = Some(skills);
            step.to_agent.push(request(skills, "skills/list", json!({ "cwds": [self.cwd.clone()] })));
        } else if self.skills_request == Some(id) {
            let mut commands = vec![json!({ "name": "compact", "description": "Summarise the chat to free up context" }), json!({ "name": "review", "description": "Review the uncommitted changes" })];
            for skill in v["result"]["data"].as_array().into_iter().flatten().flat_map(|d| d["skills"].as_array().into_iter().flatten()).filter(|s| s["enabled"] != false) {
                if let (Some(name), Some(path)) = (skill["name"].as_str(), skill["path"].as_str()) {
                    self.skills.insert(name.to_string(), path.to_string());
                    commands.push(json!({ "name": name, "description": skill["description"] }));
                }
            }
            step.to_task.push(json!({ "type": "control_response", "response": { "response": { "commands": commands } } }).to_string());
        } else if let Some(input) = self.steers.remove(&id) {
            if error.is_some() {
                self.start_turn(input, step);
            }
        } else if self.turns.remove(&id) {
            match error {
                Some(e) => self.finish(Some(e), step),
                None => self.turn = v["result"]["turn"]["id"].as_str().map(String::from),
            }
        }
    }

    fn notification(&mut self, method: &str, params: &Value, step: &mut Step) {
        let item = &params["item"];
        if self.thread.as_deref().zip(params["threadId"].as_str()).is_some_and(|(mine, from)| mine != from) {
            return;
        }
        match method {
            "turn/started" => self.turn = params["turn"]["id"].as_str().map(String::from),
            "thread/tokenUsage/updated" => {
                let usage = &params["tokenUsage"];
                self.spent = ["inputTokens", "cachedInputTokens", "outputTokens"].map(|k| usage["total"][k].as_u64().unwrap_or(0));
                if let (Some(used), Some(size)) = (usage["last"]["totalTokens"].as_u64(), usage["modelContextWindow"].as_u64()) {
                    step.to_task.push(json!({ "type": "system", "subtype": "context", "used": used, "size": size }).to_string());
                }
            }
            "item/started" => {
                let Some(id) = item["id"].as_str() else { return };
                if item["type"] == "fileChange" {
                    if self.changes.len() >= MAX_ITEMS {
                        self.changes.clear();
                    }
                    self.changes.insert(id.to_string(), item["changes"].clone());
                }
                if let Some((name, input)) = tool_of(item) {
                    let line = self.block(json!({ "type": "tool_use", "id": id, "name": name, "input": input }));
                    step.to_task.push(line);
                }
            }
            "item/completed" if item["type"] == "commandExecution" => {
                if let (Some(id), Some(output)) = (item["id"].as_str(), item["aggregatedOutput"].as_str()) {
                    step.to_task.push(json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": output }] } }).to_string());
                }
            }
            "item/completed" if item["type"] == "agentMessage" => {
                if let Some(text) = item["text"].as_str().filter(|t| !t.trim().is_empty()) {
                    let line = self.block(json!({ "type": "text", "text": text }));
                    step.to_task.push(line);
                }
            }
            "turn/plan/updated" => {
                let todos: Vec<Value> = params["plan"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| {
                        let content = e["step"].as_str()?;
                        let status = match e["status"].as_str() {
                            Some("inProgress") => "in_progress",
                            Some("completed") => "completed",
                            _ => "pending",
                        };
                        Some(json!({ "content": content, "status": status, "activeForm": content }))
                    })
                    .collect();
                if !todos.is_empty() {
                    let id = format!("codex-plan-{}", self.messages);
                    let line = self.block(json!({ "type": "tool_use", "id": id, "name": "TodoWrite", "input": { "todos": todos } }));
                    step.to_task.push(line);
                }
            }
            "turn/completed" => {
                self.turn = None;
                if params["turn"]["status"] == "interrupted" {
                    return step.to_task.push(json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "session_id": self.thread.clone().unwrap_or_default() }).to_string());
                }
                let failed = (params["turn"]["status"] == "failed").then(|| params["turn"]["error"]["message"].as_str().unwrap_or("Codex reported an error."));
                self.finish(failed, step);
            }
            _ => {}
        }
    }

    fn ask(&mut self, id: &Value, method: &str, params: &Value, step: &mut Step) {
        let item = params["itemId"].as_str().unwrap_or("");
        let (name, input) = match method {
            "item/commandExecution/requestApproval" => match params["command"].as_str() {
                Some(command) if params["networkApprovalContext"].is_null() => ("Bash", json!({ "command": command })),
                command => ("Network", json!({ "command": command, "network": params["networkApprovalContext"], "reason": params["reason"] })),
            },
            "item/fileChange/requestApproval" => {
                let changes = self.changes.get(item).unwrap_or(&Value::Null);
                match single_edit(changes).filter(|_| params["grantRoot"].is_null()) {
                    Some(path) => ("Edit", json!({ "file_path": path })),
                    None => ("ApplyPatch", json!({ "paths": paths_of(changes), "grantRoot": params["grantRoot"], "reason": params["reason"] })),
                }
            }
            _ => {
                step.to_agent.push(json!({ "id": id, "error": { "code": METHOD_NOT_FOUND, "message": "Not supported by this client." } }).to_string());
                return;
            }
        };
        self.requests += 1;
        let rid = format!("codex-{}", self.requests);
        self.asked.insert(rid.clone(), id.clone());
        step.to_task.push(json!({ "type": "control_request", "request_id": rid, "request": { "subtype": "can_use_tool", "tool_name": name, "input": input, "tool_use_id": item } }).to_string());
    }
}

impl Protocol for Bridge {
    fn from_agent(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(v) = serde_json::from_str::<Value>(line) else { return step };
        match (v["method"].as_str(), v.get("id")) {
            (Some(method), Some(id)) => self.ask(id, method, &v["params"], &mut step),
            (Some(method), None) => self.notification(method, &v["params"], &mut step),
            (None, Some(id)) => {
                if let Some(id) = id.as_u64() {
                    self.response(id, &v, &mut step);
                }
            }
            _ => {}
        }
        step
    }

    fn from_task(&mut self, line: &str) -> Step {
        let mut step = Step::default();
        let Ok(v) = serde_json::from_str::<Value>(line) else { return step };
        match v["type"].as_str() {
            Some("user") => {
                let mut input = input_of(&v["message"]["content"]);
                if self.turn.is_none() && self.run_command(&mut input, &mut step) {
                } else if let (Some(thread), Some(turn)) = (self.thread.clone(), self.turn.clone()) {
                    let id = self.id();
                    self.steers.insert(id, input.clone());
                    step.to_agent.push(request(id, "turn/steer", json!({ "threadId": thread, "expectedTurnId": turn, "input": input })));
                } else if self.thread.is_some() {
                    self.start_turn(input, &mut step);
                } else {
                    self.queued.push(input);
                }
            }
            Some("control_response") => {
                let response = &v["response"];
                if let Some(id) = response["request_id"].as_str().and_then(|r| self.asked.remove(r)) {
                    let decision = if response["response"]["behavior"] == "allow" { "accept" } else { "decline" };
                    step.to_agent.push(json!({ "id": id, "result": { "decision": decision } }).to_string());
                }
            }
            Some("control_request") if v["request"]["subtype"] == "interrupt" => {
                if let (Some(thread), Some(turn)) = (self.thread.clone(), self.turn.clone()) {
                    let id = self.id();
                    step.to_agent.push(request(id, "turn/interrupt", json!({ "threadId": thread, "turnId": turn })));
                }
            }
            _ => {}
        }
        step
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(b: &mut Bridge, v: Value) -> Step {
        b.from_agent(&v.to_string())
    }

    fn parsed(lines: &[String]) -> Vec<Value> {
        lines.iter().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn a_sub_agents_thread_never_ends_or_fills_the_parent_chat() {
        let (mut b, _) = Bridge::new("C:/work", None, None, None);
        b.thread = Some("parent".into());
        let note = |b: &mut Bridge, method: &str, item: Value, from: &str| parsed(&agent(b, json!({ "method": method, "params": { "threadId": from, "item": item, "turn": {} } })).to_task);
        assert!(note(&mut b, "item/completed", json!({ "type": "agentMessage", "text": "child" }), "child").is_empty());
        assert!(note(&mut b, "turn/completed", Value::Null, "child").is_empty());
        let spawn = json!({ "type": "collabAgentToolCall", "id": "c1", "tool": "spawnAgent", "prompt": "Find the router\nand report" });
        assert_eq!(note(&mut b, "item/started", spawn, "parent")[0]["message"]["content"][0]["input"]["description"], "Find the router");
        assert_eq!(note(&mut b, "turn/completed", Value::Null, "parent")[0]["type"], "result");
    }

    #[test]
    fn the_model_list_keeps_visible_models_and_known_efforts() {
        let found = models_of(&json!({ "data": [
            { "model": "gpt-x", "displayName": "GPT-X", "hidden": false, "supportedReasoningEfforts": [{ "reasoningEffort": "low" }, { "reasoningEffort": "ultra" }] },
            { "model": "gpt-hidden", "hidden": true },
            { "model": "not a model" }
        ] }));
        assert_eq!(found.iter().map(|m| (m.id.as_str(), m.name.as_str(), m.efforts.clone())).collect::<Vec<_>>(), [("gpt-x", "GPT-X", vec!["low".to_string()])]);
    }

    #[test]
    fn a_pack_adds_instructions_and_each_turn_reports_its_own_tokens() {
        let (bridge, _) = Bridge::new("x", None, None, None);
        let mut b = bridge.with_instructions("rules".into());
        let sent = parsed(&agent(&mut b, json!({ "id": 0, "result": {} })).to_agent);
        assert_eq!(sent[1]["params"]["developerInstructions"], "rules");
        let total = |i: u64, c: u64| json!({ "method": "thread/tokenUsage/updated", "params": { "tokenUsage": { "total": { "inputTokens": i, "cachedInputTokens": c, "outputTokens": 1 } } } });
        agent(&mut b, total(100, 40));
        let first = parsed(&agent(&mut b, json!({ "method": "turn/completed", "params": { "turn": {} } })).to_task);
        agent(&mut b, total(250, 140));
        let second = parsed(&agent(&mut b, json!({ "method": "turn/completed", "params": { "turn": {} } })).to_task);
        assert_eq!((first[0]["usage"]["input_tokens"].as_u64(), second[0]["usage"]["input_tokens"].as_u64()), (Some(60), Some(50)));
    }

    #[test]
    fn a_turn_stays_read_only_and_asks_the_user() {
        let (mut b, init) = Bridge::new("C:\\code\\shop", None, None, None);
        assert!(init.contains("\"initialize\""));
        assert!(b.from_task(r#"{"type":"user","message":{"content":[{"type":"text","text":"hi"}]}}"#).to_agent.is_empty());
        let opened = parsed(&agent(&mut b, json!({ "id": 0, "result": {} })).to_agent);
        assert_eq!((opened[1]["method"].as_str(), opened[1]["params"]["sandbox"].as_str(), opened[1]["params"]["approvalsReviewer"].as_str()), (Some("thread/start"), Some("read-only"), Some("user")));
        let turn = parsed(&agent(&mut b, json!({ "id": 1, "result": { "thread": { "id": "t-1" }, "model": "m" } })).to_agent);
        assert_eq!((turn[0]["params"]["approvalPolicy"].as_str(), turn[0]["params"]["sandboxPolicy"]["type"].as_str()), (Some("on-request"), Some("readOnly")));
    }

    #[test]
    fn approvals_become_cards_and_only_ever_accept_once() {
        let (mut b, _) = Bridge::new("C:\\code\\shop", Some("t-1"), None, None);
        let change = |id: &str, paths: Value| json!({ "method": "item/started", "params": { "item": { "type": "fileChange", "id": id, "changes": paths } } });
        agent(&mut b, change("one", json!([{ "path": "a.txt", "kind": { "type": "add" } }])));
        agent(&mut b, change("two", json!([{ "path": "a.txt", "kind": { "type": "update" } }, { "path": "b.txt", "kind": { "type": "delete" } }])));
        let ask = |b: &mut Bridge, id: u64, item: &str, extra: Value| {
            let mut params = json!({ "itemId": item });
            params.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let method = if item == "cmd" { "item/commandExecution/requestApproval" } else { "item/fileChange/requestApproval" };
            parsed(&agent(b, json!({ "id": id, "method": method, "params": params })).to_task).remove(0)["request"]["tool_name"].as_str().unwrap().to_string()
        };
        assert_eq!(ask(&mut b, 7, "one", json!({})), "Edit");
        assert_eq!(ask(&mut b, 8, "one", json!({ "grantRoot": "C:\\" })), "ApplyPatch");
        assert_eq!(ask(&mut b, 9, "two", json!({})), "ApplyPatch");
        assert_eq!(ask(&mut b, 10, "cmd", json!({ "command": "npm test" })), "Bash");
        assert_eq!(ask(&mut b, 11, "cmd", json!({ "networkApprovalContext": { "host": "example.com" } })), "Network");
        let reply = b.from_task(r#"{"type":"control_response","response":{"request_id":"codex-1","response":{"behavior":"allow"}}}"#);
        assert_eq!(parsed(&reply.to_agent)[0], json!({ "id": 7, "result": { "decision": "accept" } }));
        let refused = agent(&mut b, json!({ "id": 12, "method": "item/permissions/requestApproval", "params": {} }));
        assert!(refused.to_task.is_empty() && refused.to_agent[0].contains("error"));
    }

    #[test]
    fn a_failed_turn_ends_with_its_reason() {
        let (mut b, _) = Bridge::new("x", None, None, None);
        let done = parsed(&agent(&mut b, json!({ "method": "turn/completed", "params": { "turn": { "status": "failed", "error": { "message": "nope" } } } })).to_task);
        assert_eq!((done[0]["is_error"].as_bool(), done[0]["result"].as_str()), (Some(true), Some("nope")));
    }
}
