//! Reads GitHub Copilot CLI session logs (`~/.copilot/session-state/<id>/events.jsonl`, older
//! `<id>.jsonl`) and Visual Studio's (same format under `%LOCALAPPDATA%/Microsoft/VisualStudio/CopilotCli`,
//! but no `session.usage_record`), read-only. Undocumented format; checked 2026-11-27 against the shape (not the
//! content) of 68 real sessions. Lines are `{"type", "data", "id", "timestamp", "parentId"}`.
//! - session.start / session.resume: `context.cwd`, `selectedModel` → waiting for you
//! - user.message (`content`), assistant.turn_start → working. NOT assistant.turn_end: Copilot ends
//!   a "turn" after every model call; `session.usage_checkpoint` marks the finished task.
//! - permission.requested / .completed → needs you / working again
//! - tool.execution_start / _complete of `ask_question` (Visual Studio) or `ask_user` (CLI): a
//!   question to the user → needs you / working again
//! - session.usage_record (`usage.model`, `inputTokens`, `outputTokens`,
//!   `copilotUsage.totalNanoAiu` = AI credits used) → one request
//! - subagent.started / .completed (`toolCallId`, `agentName`, `agentDescription`, `executionMode`)
//! - abort, session.shutdown (→ ended)
//!
//! Copilot bills in AI credits, not per token at list price, so no USD cost is estimated; the
//! logged credits feed the plan-usage estimate (`limits.rs`).

use crate::logs::{self, FileData, Provider, Request, SubAgent};
use crate::turns;
use jiff::Timestamp;
use serde_json::Value;

/// Events we read. Everything else (other tool calls, hooks, base64 assets, model snapshots; most of
/// the ~1 GB a heavy user has) is skipped before JSON parsing.
const SHELL_TOOLS: [&str; 3] = ["powershell", "bash", "shell"];
const EDIT_TOOLS: [&str; 4] = ["edit", "create", "str_replace_editor", "apply_patch"];
const WORK_TOOLS: &[&str] = &["powershell", "bash", "shell", "edit", "create", "str_replace_editor", "apply_patch"];

const HANDLED: &[&str] = &[
    "session.start",
    "session.resume",
    "session.model_change",
    "session.auto_mode_resolved",
    "user.message",
    "assistant.turn_start",
    "session.usage_record",
    "session.usage_checkpoint",
    "permission.requested",
    "permission.completed",
    "abort",
    "session.shutdown",
    "subagent.started",
    "subagent.completed",
    "subagent.failed",
];

/// Tools that stop and wait for the user's answer.
const QUESTION_TOOLS: [&str; 2] = ["ask_question", "ask_user"];

/// `entrypoint` of sessions from Visual Studio's own Copilot folder.
pub const VISUAL_STUDIO: &str = "visual-studio";

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct CopilotModel {
    pub id: String,
    pub name: String,
    pub vendor: String,
    /// Reasoning-effort levels the model accepts (`--reasoning-effort`); empty when unknown.
    pub efforts: Vec<String>,
}

/// Copilot CLI keeps the model list it last fetched from GitHub inside its own database. We read
/// the file as plain bytes (no SQL, read-only, 16 MB cap per file) and pick out each
/// `"id":"..."` that has a `"name"` and `"vendor"` right after it or before it in the same entry.
pub fn model_catalog(bytes: &[u8]) -> Vec<CopilotModel> {
    let text = String::from_utf8_lossy(bytes);
    let field = |s: &str, key: &str| -> Option<String> {
        let at = s.find(key)? + key.len();
        let v: String = s[at..].chars().take_while(|c| *c != '"').take(60).collect();
        (!v.is_empty()).then_some(v)
    };
    let mut out: Vec<CopilotModel> = Vec::new();
    for (i, _) in text.match_indices("\"id\":\"") {
        let rest = &text[i..];
        let end = rest.char_indices().nth(700).map_or(rest.len(), |(b, _)| b);
        let mut win = &rest[..end];
        // Another entry's fields can't belong to this one: stop at the next "id".
        if let Some(n) = win[6..].find("\"id\":\"") { win = &win[..n + 6]; }
        let (Some(id), Some(name), Some(vendor)) = (field(win, "\"id\":\""), field(win, "\"name\":\""), field(win, "\"vendor\":\"")) else { continue };
        if !crate::actions::valid_copilot_model(&id) || id == "auto" || out.iter().any(|m| m.id == id) { continue }
        out.push(CopilotModel { id, name, vendor, efforts: Vec::new() });
    }
    out
}

/// Copilot writes the list it fetched from GitHub into its debug log
/// (`fetched model catalog from CAPI {"count":N,"models":"[...]"}`). Only models you can chat
/// with are kept; helper models (utility, decision, search, embedding) are not offered.
pub fn models_from_log(text: &str) -> Vec<CopilotModel> {
    let mut out: Vec<CopilotModel> = Vec::new();
    for line in text.lines().filter(|l| l.contains("fetched model catalog from CAPI")) {
        let Some(at) = line.find("{\"count\"") else { continue };
        let Some(Ok(outer)) = serde_json::Deserializer::from_str(&line[at..]).into_iter::<Value>().next() else { continue };
        let Some(Ok(Value::Array(models))) = outer["models"].as_str().map(serde_json::from_str::<Value>) else { continue };
        for m in models {
            let (Some(id), Some(name), Some(vendor)) = (m["id"].as_str(), m["name"].as_str(), m["vendor"].as_str()) else { continue };
            let helper = ["utility", "decision", "search", "embedding", "free-auto"].iter().any(|w| id.contains(w));
            let usable = m["model_picker_enabled"] == true || m["supported_endpoints"].as_array().is_some_and(|e| !e.is_empty());
            if m["capabilities"]["type"] != "chat" || helper || !usable || id == "auto" || !crate::actions::valid_copilot_model(id) || out.iter().any(|x| x.id == id) {
                continue;
            }
            let efforts = m["capabilities"]["supports"]["reasoning_effort"].as_array().into_iter().flatten().filter_map(|e| e.as_str()).filter(|e| crate::actions::EFFORTS.contains(e)).map(String::from).collect();
            out.push(CopilotModel { id: id.into(), name: name.chars().take(60).collect(), vendor: vendor.chars().take(40).collect(), efforts });
        }
    }
    out
}

pub fn mark_visual_studio(d: &mut FileData, session: &str) {
    let m = d.meta.entry(session.to_string()).or_default();
    m.provider = Provider::Copilot;
    m.entrypoint = VISUAL_STUDIO.into();
}

/// One billed request (or, for Visual Studio, one finished task).
fn push_usage(d: &mut FileData, session: &str, id: Option<&str>, ts: Timestamp, model: Option<&str>, (input, output): (u64, u64), nano_aiu: Option<f64>) {
    let cwd = d.meta.get(session).map(|m| m.cwd.as_str()).unwrap_or_default();
    let project = if cwd.is_empty() { "unknown".to_string() } else { logs::project_name(cwd) };
    let model = model.map(str::to_string).or_else(|| d.model.clone()).unwrap_or_else(|| "copilot".into());
    d.push_request(Request {
        provider: Provider::Copilot,
        key: id.map(|id| format!("copilot:{id}")),
        ts,
        session: session.to_string(),
        project,
        model: logs::one_line(&model, 64),
        tokens: input + output, // shortcut: cache tokens left out; unclear whether input already includes them
        output,
        cost: None,
        cache_saved: 0.0,
        // Nano AI units; 1e9 = one GitHub AI credit ($0.01).
        ai_credits: nano_aiu.map(|n| n / 1e9),
    });
}

/// First non-empty string under any of `keys`.
fn text<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|k| v[k].as_str()).filter(|s| !s.is_empty())
}

/// A user message's text: `content` (string or `[{text}]`), `text`, or `message`.
fn prompt(p: &Value) -> String {
    if let Some(t) = text(p, &["content", "text", "message", "prompt"]) {
        return t.to_string();
    }
    p["content"].as_array().map(|parts| parts.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join(" ")).unwrap_or_default()
}

pub fn ingest(d: &mut FileData, line: &str, session: &str) {
    // Real lines start with the type, so most are skipped without parsing.
    if let Some(kind) = line.strip_prefix("{\"type\":\"").and_then(|r| r.split('"').next()) {
        // Tool events are many and large: parse only a question and its answer.
        let wanted = match kind {
            "tool.execution_start" => QUESTION_TOOLS.iter().chain(WORK_TOOLS).any(|t| line.contains(&format!("\"{t}\""))),
            "tool.execution_complete" => d.question.as_deref().is_some_and(|id| line.contains(id)) || d.checking.keys().any(|id| line.contains(id.as_str())),
            _ => HANDLED.contains(&kind),
        };
        if !wanted {
            return;
        }
    }
    let Ok(v) = serde_json::from_str::<Value>(line) else { return };
    let Some(kind) = v["type"].as_str() else { return };
    let p = if v["data"].is_object() { &v["data"] } else if v["payload"].is_object() { &v["payload"] } else { &v };
    let ts = v["timestamp"].as_str().and_then(|t| t.parse::<Timestamp>().ok());
    if v["agentId"].is_string() && matches!(kind, "user.message" | "assistant.turn_start" | "session.model_change") {
        return;
    }
    let m = d.meta.entry(session.to_string()).or_default();
    m.provider = Provider::Copilot;
    if m.entrypoint.is_empty() {
        m.entrypoint = "copilot-cli".into();
    }
    if let Some(t) = ts {
        m.last_ts = Some(m.last_ts.map_or(t, |l| l.max(t)));
    }
    // The session's own model. Never from sub-agent or usage events (those may be other models).
    let model = match kind {
        "session.start" | "session.resume" => text(p, &["selectedModel", "model", "modelId"]),
        "session.model_change" => text(p, &["newModel", "model"]),
        "session.auto_mode_resolved" => text(p, &["chosenModel"]),
        _ => None,
    };
    if let Some(model) = model.filter(|x| *x != "auto") {
        d.model = Some(model.to_string());
        m.model = Some(logs::one_line(model, 64));
    }

    match kind {
        "session.start" | "session.resume" => {
            if let Some(v) = p["copilotVersion"].as_str() {
                d.version = v.chars().take(40).collect();
            }
            if let Some(cwd) = text(&p["context"], &["cwd"]).or_else(|| text(p, &["cwd", "workingDirectory"])) {
                m.cwd = cwd.to_string();
            }
            m.last_stop = Some("end_turn".into()); // open, waiting for a prompt
            d.question = None;
            m.ended = false;
        }
        "user.message" => {
            let t = logs::one_line(&prompt(p), logs::MAX_PROMPT_CHARS);
            if !t.is_empty() {
                d.titles.entry(session.to_string()).or_insert_with(|| logs::title_from(&t));
                m.last_prompt = t.clone();
                m.last_stop = None;
                m.ended = false;
                d.question = None;
                if let Some(at) = ts {
                    d.start_turn(session, at, &t, "");
                }
                return;
            }
            m.last_stop = None;
            m.ended = false;
            d.question = None;
        }
        "tool.execution_start" => {
            if let (Some(name), Some(id)) = (text(p, &["toolName"]), text(p, &["toolCallId"])) {
                if QUESTION_TOOLS.contains(&name) {
                    d.question = Some(id.to_string());
                    m.last_stop = Some("needs_input".into());
                } else if SHELL_TOOLS.contains(&name) {
                    if let Some((label, masked)) = p["arguments"]["command"].as_str().and_then(turns::check_command) {
                        d.checking.insert(id.to_string(), (session.to_string(), label, masked));
                    }
                } else if EDIT_TOOLS.contains(&name) {
                    d.edited(session);
                }
            }
        }
        "tool.execution_complete" => {
            if let Some((session, label, masked)) = text(p, &["toolCallId"]).and_then(|id| d.checking.remove(id)) {
                d.finish_check(&session, label, turns::outcome(p["success"] == false, masked));
            }
            let m = d.meta.entry(session.to_string()).or_default();
            if d.question.is_some() && d.question.as_deref() == text(p, &["toolCallId"]) {
                d.question = None;
                m.last_stop = None;
            }
        }
        // A permission for a parallel tool call must not hide a question that is still open.
        "permission.completed" if d.question.is_some() => {}
        "assistant.turn_start" | "permission.completed" => m.last_stop = None,
        "permission.requested" => m.last_stop = Some("needs_input".into()),
        "abort" => {
            m.last_stop = Some("end_turn".into());
            d.question = None;
        }
        "session.usage_checkpoint" => {
            m.last_stop = Some("end_turn".into());
            // Visual Studio writes no usage records, only this running credit total per session.
            if m.entrypoint == VISUAL_STUDIO {
                let (Some(ts), Some(total)) = (ts, p["totalNanoAiu"].as_f64()) else { return };
                let total = total as u64;
                let used = total.saturating_sub(d.total);
                d.total = total;
                if used > 0 {
                    push_usage(d, session, v["id"].as_str(), ts, None, (0, 0), Some(used as f64));
                }
            }
        }
        "session.shutdown" => {
            d.question = None;
            m.last_stop = Some("end_turn".into());
            m.ended = true;
        }
        "session.usage_record" => {
            let Some(ts) = ts else { return };
            let u = &p["usage"];
            let n = |k: &str| u[k].as_u64().unwrap_or(0);
            let nano = u["copilotUsage"]["totalNanoAiu"].as_f64().filter(|n| n.is_finite() && *n >= 0.0);
            push_usage(d, session, v["id"].as_str(), ts, text(u, &["model", "responseModel"]), (n("inputTokens"), n("outputTokens")), nano);
        }
        "subagent.started" | "subagent.completed" | "subagent.failed" => {
            let Some(id) = text(p, &["toolCallId", "tool_call_id", "agentId", "id"]) else { return };
            let a = d.agents.entry(id.to_string()).or_insert_with(|| SubAgent {
                id: id.to_string(),
                session: session.to_string(),
                kind: logs::one_line(text(p, &["agentName", "agentDisplayName", "agentType", "name"]).unwrap_or("subagent"), 40),
                description: logs::one_line(text(p, &["agentDescription", "description", "prompt"]).unwrap_or(""), 120),
                background: p["executionMode"].as_str() == Some("background"),
                model: logs::one_line(text(p, &["model"]).unwrap_or(""), 64),
                started: ts,
                ..Default::default()
            });
            a.last = ts.or(a.last);
            a.finished = kind != "subagent.started";
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn models_from_log_keeps_chat_models_only() {
        let models = r#"[{"id":"claude-opus-5.6","name":"Claude Opus 5.6","vendor":"Anthropic","model_picker_enabled":false,"supported_endpoints":["/v1/messages"],"capabilities":{"type":"chat","supports":{"reasoning_effort":["none","low","max","bogus"]}}},{"id":"gpt-6-luna-utility","name":"x","vendor":"OpenAI","model_picker_enabled":true,"capabilities":{"type":"chat"}},{"id":"text-embedding-3-small","name":"e","vendor":"Azure","model_picker_enabled":true,"capabilities":{"type":"embeddings"}},{"id":"gpt-4","name":"GPT 4","vendor":"Azure","model_picker_enabled":false,"supported_endpoints":[],"capabilities":{"type":"chat"}}]"#;
        let line = format!("2026-12-22T13:21:17Z [DEBUG] [rust:capi_models] fetched model catalog from CAPI {}\nnoise", serde_json::json!({"count": 4, "models": models}));
        let got = models_from_log(&line);
        assert_eq!(got.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["claude-opus-5.6"]);
        assert_eq!(got[0].efforts, ["low", "max"]);
        assert!(models_from_log("nothing here").is_empty());
    }

    #[test]
    fn a_sub_agents_lines_never_change_the_chat() {
        let d = feed(&[
            r#"{"type":"session.start","data":{"selectedModel":"gpt-5","context":{"cwd":"C:\\code\\demo"}},"timestamp":"2026-06-15T12:00:00Z"}"#,
            r#"{"type":"user.message","data":{"content":"mine"},"timestamp":"2026-06-15T12:00:01Z"}"#,
            r#"{"type":"session.model_change","data":{"newModel":"claude-haiku-5"},"agentId":"agent-1","timestamp":"2026-06-15T12:00:02Z"}"#,
            r#"{"type":"user.message","data":{"content":"its task","source":"agent-1"},"agentId":"agent-1","timestamp":"2026-06-15T12:00:03Z"}"#,
        ]);
        let m = &d.meta["cs1"];
        assert_eq!((m.last_prompt.as_str(), m.model.as_deref(), d.turns["cs1"].len()), ("mine", Some("gpt-5"), 1));
    }

    #[test]
    fn model_catalog_reads_entries_in_both_field_orders() {
        let raw = br#"junk{"capabilities":{"limits":{"max":1}},"id":"gpt-6.1-sol","modelPickerCategory":"powerful","name":"GPT-6.1 Sol","policy":{"state":"enabled"},"vendor":"OpenAI"},{"id":"claude-opus-5.5","name":"Claude Opus 5.5","vendor":"Anthropic"},{"id":"no-name-here"},{"id":"bad id","name":"x","vendor":"y"}"#;
        let got = model_catalog(raw);
        let ids: Vec<_> = got.iter().map(|m| (m.id.as_str(), m.name.as_str())).collect();
        assert_eq!(ids, [("gpt-6.1-sol", "GPT-6.1 Sol"), ("claude-opus-5.5", "Claude Opus 5.5")]);
    }

    use super::*;

    // Synthetic lines in the real shape (values made up).
    fn feed(lines: &[&str]) -> FileData {
        let mut d = FileData::default();
        for l in lines {
            ingest(&mut d, l, "cs1");
        }
        d
    }

    const START: &str = r#"{"type":"session.start","data":{"sessionId":"cs1","selectedModel":"claude-sonnet-4.5","context":{"cwd":"/home/dev/api-gateway","branch":"main"}},"id":"e1","timestamp":"2026-06-15T12:00:00Z","parentId":null}"#;
    const ASK: &str = r#"{"type":"user.message","data":{"content":"add rate limiting","parentAgentTaskId":"x"},"id":"e2","timestamp":"2026-06-15T12:00:05Z","parentId":"e1"}"#;

    #[test]
    fn reads_session_prompt_usage_and_working_state() {
        let d = feed(&[
            START,
            ASK,
            r#"{"type":"assistant.turn_start","data":{"turnId":"0"},"id":"e3","timestamp":"2026-06-15T12:00:06Z","parentId":"e2"}"#,
            r#"{"type":"session.usage_record","data":{"usage":{"model":"gpt-6.1-terra","inputTokens":1000,"outputTokens":120,"cacheReadTokens":500,"cost":1,"copilotUsage":{"totalNanoAiu":2500000000}}},"id":"e4","timestamp":"2026-06-15T12:00:09Z","parentId":"e3"}"#,
            r#"{"type":"assistant.turn_end","data":{"turnId":"0"},"id":"e5","timestamp":"2026-06-15T12:00:10Z","parentId":"e4"}"#,
            r#"{"type":"subagent.started","data":{"toolCallId":"t1","agentName":"explore","agentDescription":"Find the router","executionMode":"background","model":"claude-haiku-4.5"},"id":"e6","timestamp":"2026-06-15T12:00:11Z","parentId":"e5"}"#,
            "not json",
        ]);
        let m = &d.meta["cs1"];
        // turn_end after one model call is NOT the end of the task
        assert_eq!((m.provider, m.cwd.as_str(), m.last_stop.as_deref()), (Provider::Copilot, "/home/dev/api-gateway", None));
        assert_eq!(m.model.as_deref(), Some("claude-sonnet-4.5")); // not the sub-agent's model
        assert_eq!(d.titles["cs1"], "add rate limiting");
        let r = &d.requests[0];
        assert_eq!((d.requests.len(), r.output, r.tokens, r.model.as_str(), r.project.as_str(), r.cost), (1, 120, 1120, "gpt-6.1-terra", "api-gateway", None));
        assert_eq!(r.ai_credits, Some(2.5));
        let a = &d.agents["t1"];
        assert_eq!((a.kind.as_str(), a.description.as_str(), a.background, a.finished), ("explore", "Find the router", true, false));
    }

    #[test]
    fn credit_field_distinguishes_zero_from_missing_or_invalid() {
        let line = |id, usage| format!(r#"{{"type":"session.usage_record","data":{{"usage":{usage}}},"id":"{id}","timestamp":"2026-06-15T12:00:09Z"}}"#);
        let mut d = feed(&[START]);
        for (id, usage) in [("a", r#"{"copilotUsage":{"totalNanoAiu":0}}"#), ("b", r#"{}"#), ("c", r#"{"copilotUsage":{"totalNanoAiu":-1}}"#)] {
            ingest(&mut d, &line(id, usage), "cs1");
        }
        assert_eq!(d.requests.iter().map(|r| r.ai_credits).collect::<Vec<_>>(), [Some(0.0), None, None]);
    }

    #[test]
    fn visual_studio_counts_credits_from_the_running_total() {
        let mut d = FileData::default();
        mark_visual_studio(&mut d, "cs1");
        for (id, total) in [("a", 2_000_000_000u64), ("b", 5_000_000_000), ("c", 5_000_000_000)] {
            let line = format!(r#"{{"type":"session.usage_checkpoint","data":{{"totalNanoAiu":{total}}},"id":"{id}","timestamp":"2026-06-15T12:01:00Z"}}"#);
            ingest(&mut d, &line, "cs1");
        }
        assert_eq!(d.requests.iter().map(|r| r.ai_credits).collect::<Vec<_>>(), [Some(2.0), Some(3.0)]);
        assert_eq!((d.meta["cs1"].entrypoint.as_str(), d.meta["cs1"].last_stop.as_deref()), (VISUAL_STUDIO, Some("end_turn")));
        // CLI sessions report usage per request; their checkpoints must not count twice
        let cli = feed(&[START, r#"{"type":"session.usage_checkpoint","data":{"totalNanoAiu":9},"id":"d","timestamp":"2026-06-15T12:01:00Z"}"#]);
        assert!(cli.requests.is_empty());
    }

    #[test]
    fn a_question_needs_you_until_it_is_answered() {
        for tool in QUESTION_TOOLS {
            let mut d = feed(&[START, ASK]);
            let mut state = |kind: &str, data: &str| {
                let line = format!(r#"{{"type":"{kind}","data":{data},"id":"q","timestamp":"2026-06-15T12:00:30Z"}}"#);
                ingest(&mut d, &line, "cs1");
                d.meta["cs1"].last_stop.clone()
            };
            let needs = Some("needs_input".to_string());
            assert_eq!(state("tool.execution_start", &format!(r#"{{"toolCallId":"c1","toolName":"{tool}"}}"#)), needs);
            // another tool finishing, or its permission, doesn't answer the question
            assert_eq!(state("tool.execution_complete", r#"{"toolCallId":"c2"}"#), needs);
            assert_eq!(state("permission.completed", r#"{"requestId":"r1"}"#), needs);
            assert_eq!(state("tool.execution_complete", r#"{"toolCallId":"c1"}"#), None);
        }
    }

    #[test]
    fn checkpoint_is_done_permission_is_needs_you_shutdown_ends() {
        let mut d = feed(&[START, ASK]);
        ingest(&mut d, r#"{"type":"permission.requested","data":{"requestId":"r1"},"id":"e7","timestamp":"2026-06-15T12:00:20Z","parentId":null}"#, "cs1");
        assert_eq!(d.meta["cs1"].last_stop.as_deref(), Some("needs_input"));
        ingest(&mut d, r#"{"type":"permission.completed","data":{"requestId":"r1"},"id":"e8","timestamp":"2026-06-15T12:00:25Z","parentId":null}"#, "cs1");
        assert_eq!(d.meta["cs1"].last_stop, None);
        ingest(&mut d, r#"{"type":"session.usage_checkpoint","data":{"totalPremiumRequests":1},"id":"e9","timestamp":"2026-06-15T12:01:00Z","parentId":null}"#, "cs1");
        assert_eq!(d.meta["cs1"].last_stop.as_deref(), Some("end_turn"));
        ingest(&mut d, r#"{"type":"session.shutdown","data":{},"id":"e10","timestamp":"2026-06-15T12:10:00Z","parentId":null}"#, "cs1");
        assert!(d.meta["cs1"].ended);
        // skipped event types never touch state, even when they'd parse
        ingest(&mut d, r#"{"type":"tool.execution_start","data":{"model":"other"},"id":"e11","timestamp":"2026-06-15T13:00:00Z"}"#, "cs1");
        assert_eq!(d.meta["cs1"].last_ts, Some("2026-06-15T12:10:00Z".parse().unwrap()));
    }
}
