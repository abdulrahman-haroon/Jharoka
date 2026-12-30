use serde::Serialize;
use serde_json::{json, Value};
use std::net::{IpAddr, SocketAddr, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const BASE: &str = "http://127.0.0.1:11434";
pub const CONTEXT: u64 = 65_536;
const PREFIX: &str = "local:";

pub fn name_of(model: &str) -> Option<&str> {
    model.strip_prefix(PREFIX)
}

pub fn valid_name(name: &str) -> bool {
    let parts: Vec<&str> = name.split('/').collect();
    let (path, tag) = match parts.last().and_then(|p| p.split_once(':')) {
        Some((_, tag)) => (&name[..name.len() - tag.len() - 1], Some(tag)),
        None => (name, None),
    };
    let word = |s: &str| !s.is_empty() && !s.starts_with(['-', '.']) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'));
    let segments: Vec<&str> = path.split('/').collect();
    let registry_ok = match segments.len() {
        1 | 2 => !segments[0].contains('.') || segments.len() == 1,
        3 => segments[0] == "hf.co",
        _ => false,
    };
    name.len() <= 200 && registry_ok && segments.iter().all(|s| word(s)) && tag.is_none_or(word) && !is_cloud(name)
}

fn is_cloud(name: &str) -> bool {
    name.rsplit_once(':').is_some_and(|(_, tag)| tag == "cloud" || tag.ends_with("-cloud"))
}

pub fn chat_model(picked: Option<&str>, logged: Option<&str>) -> Option<String> {
    match (picked, logged) {
        (Some(p), _) => Some(p.to_string()),
        (None, Some(m)) if !m.contains("claude") && valid_name(m) => Some(format!("{PREFIX}{m}")),
        _ => None,
    }
}

pub const NO_PROJECT: &str = "No project";

pub const CHAT_ONLY: [&str; 6] = ["--tools", "", "--system-prompt", "You are a helpful assistant. You cannot read files, run commands or search the web in this chat. When asked about something recent or specific that you do not know for certain, say you cannot check it instead of guessing.", "--settings", r#"{"disableAllHooks":true}"#];

pub fn env(name: &str) -> Vec<(&'static str, String)> {
    vec![
        ("ANTHROPIC_BASE_URL", BASE.to_string()),
        ("ANTHROPIC_AUTH_TOKEN", "ollama".to_string()),
        ("ANTHROPIC_API_KEY", String::new()),
        ("ANTHROPIC_DEFAULT_OPUS_MODEL", name.to_string()),
        ("ANTHROPIC_DEFAULT_SONNET_MODEL", name.to_string()),
        ("ANTHROPIC_DEFAULT_HAIKU_MODEL", name.to_string()),
        ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", CONTEXT.to_string()),
        ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1".to_string()),
    ]
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Model {
    pub name: String,
    pub bytes: u64,
    pub tools: bool,
    pub ready: bool,
    pub loaded: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Pull {
    pub name: String,
    pub status: String,
    pub done: u64,
    pub total: u64,
    pub error: String,
    pub running: bool,
    pub paused: bool,
    #[serde(skip)]
    parts: std::collections::HashMap<String, (u64, u64)>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Status {
    pub running: bool,
    pub version: String,
    pub patched: bool,
    pub exposed: bool,
    pub models: Vec<Model>,
    pub pull: Pull,
}

#[derive(Serialize, Clone, Debug)]
pub struct Found {
    pub name: String,
    pub downloads: u64,
}

fn pull_state() -> &'static Mutex<Pull> {
    static PULL: OnceLock<Mutex<Pull>> = OnceLock::new();
    PULL.get_or_init(Default::default)
}

const CANCEL: u8 = 1;
const PAUSE: u8 = 2;
static STOP: AtomicU8 = AtomicU8::new(0);

fn client(timeout: Option<Duration>) -> Result<reqwest::Client, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let mut builder = reqwest::Client::builder().connect_timeout(Duration::from_secs(3)).redirect(reqwest::redirect::Policy::none());
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    builder.build().map_err(|e| e.to_string())
}

async fn call(method: reqwest::Method, path: &str, body: Option<Value>, seconds: u64) -> Result<Value, String> {
    let mut request = client(Some(Duration::from_secs(seconds)))?.request(method, format!("{BASE}{path}"));
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await.map_err(|_| "Ollama isn't answering. Start Ollama and try again.".to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(value["error"].as_str().map_or_else(|| format!("Ollama answered {status}."), |e| e.chars().take(300).collect()));
    }
    Ok(value)
}

fn patched(version: &str) -> bool {
    let mut n = version.split(['.', '-']).map(|p| p.parse::<u32>().unwrap_or(0));
    (n.next().unwrap_or(0), n.next().unwrap_or(0), n.next().unwrap_or(0)) >= (0, 17, 1)
}

fn listed(tags: &Value) -> Vec<Model> {
    tags["models"].as_array().into_iter().flatten()
        .filter(|m| m["remote_model"].as_str().is_none_or(str::is_empty) && m["remote_host"].as_str().is_none_or(str::is_empty))
        .filter_map(|m| Some(Model { name: m["name"].as_str().filter(|n| valid_name(n))?.to_string(), bytes: m["size"].as_u64().unwrap_or(0), ..Model::default() }))
        .collect()
}

fn has_context(parameters: &str) -> bool {
    parameters.lines().filter_map(|l| l.trim().strip_prefix("num_ctx")).any(|v| v.trim().parse::<u64>().is_ok_and(|n| n >= CONTEXT))
}

fn exposed() -> bool {
    let lan = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.1:9").and_then(|_| s.local_addr())).map(|a| a.ip());
    matches!(lan, Ok(ip @ IpAddr::V4(v4)) if !v4.is_loopback() && !v4.is_unspecified() && TcpStream::connect_timeout(&SocketAddr::new(ip, 11434), Duration::from_millis(300)).is_ok())
}

pub async fn status() -> Status {
    let pull = pull_state().lock().map(|p| p.clone()).unwrap_or_default();
    let Ok(version) = call(reqwest::Method::GET, "/api/version", None, 3).await else { return Status { pull, ..Status::default() } };
    let version = version["version"].as_str().unwrap_or("").chars().take(40).collect::<String>();
    let mut models = call(reqwest::Method::GET, "/api/tags", None, 10).await.map(|v| listed(&v)).unwrap_or_default();
    let running = call(reqwest::Method::GET, "/api/ps", None, 10).await.unwrap_or(Value::Null);
    for m in &mut models {
        let show = call(reqwest::Method::POST, "/api/show", Some(json!({ "model": m.name })), 10).await.unwrap_or(Value::Null);
        m.tools = show["capabilities"].as_array().is_some_and(|c| c.iter().any(|c| c == "tools"));
        m.ready = m.tools && has_context(show["parameters"].as_str().unwrap_or(""));
        m.loaded = running["models"].as_array().is_some_and(|r| r.iter().any(|r| r["name"] == m.name.as_str()));
    }
    Status { running: true, patched: patched(&version), version, exposed: exposed(), models, pull }
}

pub async fn prepare(name: &str) -> Result<(), String> {
    check(name)?;
    let show = call(reqwest::Method::POST, "/api/show", Some(json!({ "model": name })), 10).await?;
    if !show["capabilities"].as_array().is_some_and(|c| c.iter().any(|c| c == "tools")) {
        return Err("This model can't use tools, so it can't work as a coding agent.".into());
    }
    if has_context(show["parameters"].as_str().unwrap_or("")) {
        return Ok(());
    }
    call(reqwest::Method::POST, "/api/create", Some(json!({ "model": name, "from": name, "parameters": { "num_ctx": CONTEXT }, "stream": false })), 600).await.map(drop)
}

pub fn accepts_pictures(name: &str) -> Result<(), String> {
    check(name)?;
    let show = tauri::async_runtime::block_on(call(reqwest::Method::POST, "/api/show", Some(json!({ "model": name })), 10))?;
    if show["capabilities"].as_array().is_some_and(|c| c.iter().any(|c| c == "vision")) {
        return Ok(());
    }
    Err("This local model can't see pictures. Remove the picture, or pick a model that can.".into())
}

fn check(name: &str) -> Result<(), String> {
    valid_name(name).then_some(()).ok_or_else(|| "That isn't a model name Jharoka can use (cloud models are not allowed).".into())
}

pub async fn remove(name: &str) -> Result<(), String> {
    check(name)?;
    call(reqwest::Method::DELETE, "/api/delete", Some(json!({ "model": name })), 60).await.map(drop)
}

pub async fn load(name: &str, on: bool) -> Result<(), String> {
    check(name)?;
    call(reqwest::Method::POST, "/api/generate", Some(json!({ "model": name, "keep_alive": if on { -1 } else { 0 } })), 600).await.map(drop)
}

pub async fn warm(name: &str) -> Result<(), String> {
    check(name)?;
    call(reqwest::Method::POST, "/api/generate", Some(json!({ "model": name, "keep_alive": "15m" })), 600).await.map(drop)
}

fn progress(pull: &mut Pull, line: &str) {
    let Ok(v) = serde_json::from_str::<Value>(line) else { return };
    if let Some(error) = v["error"].as_str() {
        pull.error = error.chars().take(300).collect();
    }
    if let Some(status) = v["status"].as_str() {
        pull.status = status.chars().take(80).collect();
    }
    if let (Some(digest), Some(total)) = (v["digest"].as_str(), v["total"].as_u64()) {
        pull.parts.insert(digest.to_string(), (v["completed"].as_u64().unwrap_or(0).min(total), total));
        pull.done = pull.parts.values().map(|p| p.0).sum();
        pull.total = pull.parts.values().map(|p| p.1).sum();
    }
}

fn update(f: impl FnOnce(&mut Pull)) {
    if let Ok(mut p) = pull_state().lock() {
        f(&mut p);
    }
}

pub fn begin_pull(name: &str) -> Result<(), String> {
    check(name)?;
    let mut p = pull_state().lock().map_err(|e| e.to_string())?;
    if p.running {
        return Err("One download at a time. Wait for it or cancel it.".into());
    }
    STOP.store(0, Ordering::Relaxed);
    *p = Pull { name: name.to_string(), status: "starting".into(), running: true, ..Pull::default() };
    Ok(())
}

pub fn stop_pull(pause: bool) {
    STOP.store(if pause { PAUSE } else { CANCEL }, Ordering::Relaxed);
    update(|p| {
        if !p.running {
            *p = Pull::default();
        }
    });
}

async fn stream_pull(name: &str) -> Result<(), String> {
    let mut response = client(None)?.post(format!("{BASE}/api/pull")).json(&json!({ "model": name })).send().await.map_err(|_| "Ollama isn't answering.".to_string())?;
    if !response.status().is_success() {
        return Err(format!("Ollama answered {}.", response.status()));
    }
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        let chunk = response.chunk().await.map_err(|e| format!("The download stopped: {e}"))?;
        if STOP.load(Ordering::Relaxed) != 0 {
            return Err("Cancelled.".into());
        }
        let Some(chunk) = chunk else { break };
        buffer.extend_from_slice(&chunk);
        while let Some(end) = buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            update(|p| progress(p, &String::from_utf8_lossy(&line)));
        }
        if buffer.len() > 65_536 {
            return Err("Ollama sent a line that is too long.".into());
        }
    }
    let error = pull_state().lock().map(|p| p.error.clone()).unwrap_or_default();
    if error.is_empty() { Ok(()) } else { Err(error) }
}

pub async fn run_pull(name: String) -> bool {
    let outcome = stream_pull(&name).await;
    let ready = match &outcome {
        Ok(()) => {
            update(|p| p.status = "preparing".into());
            prepare(&name).await
        }
        Err(e) => Err(e.clone()),
    };
    let stop = STOP.load(Ordering::Relaxed);
    update(|p| {
        if outcome.is_err() && stop == CANCEL {
            *p = Pull::default();
            return;
        }
        p.running = false;
        p.paused = outcome.is_err() && stop == PAUSE;
        p.status = if outcome.is_ok() { "done".into() } else { String::new() };
        p.error = ready.as_ref().err().filter(|_| !p.paused).cloned().unwrap_or_default();
    });
    ready.is_ok()
}

pub async fn search(query: &str) -> Result<Vec<Found>, String> {
    let query: String = query.trim().chars().take(80).collect();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let url = reqwest::Url::parse_with_params("https://huggingface.co/api/models", [("search", query.as_str()), ("filter", "gguf"), ("sort", "downloads"), ("direction", "-1"), ("limit", "25")]).map_err(|e| e.to_string())?;
    let response = client(Some(Duration::from_secs(15)))?.get(url).send().await.map_err(|e| format!("Couldn't search Hugging Face: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Hugging Face answered {}.", response.status()));
    }
    Ok(found(&response.json::<Value>().await.map_err(|e| e.to_string())?))
}

fn found(v: &Value) -> Vec<Found> {
    v.as_array().into_iter().flatten()
        .filter_map(|m| {
            let name = format!("hf.co/{}", m["id"].as_str()?);
            valid_name(&name).then(|| Found { name, downloads: m["downloads"].as_u64().unwrap_or(0) })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names_are_library_or_hugging_face_and_never_cloud_or_flags() {
        for ok in ["qwen3.5:9b", "huihui_ai/glm-4.7-flash-abliterated:q4_K_S", "hf.co/mradermacher/X-GGUF:Q4_K_M", "gpt-oss"] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in ["", "--insecure", "evil.com/a/b", "evil.com/a", "a/b/c/d", "gpt-oss:120b-cloud", "glm:cloud", "../x", "a b", "a:", "http://x/y"] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn a_resumed_local_chat_stays_local() {
        assert_eq!(chat_model(None, Some("qwen3.5:9b")).as_deref(), Some("local:qwen3.5:9b"));
        assert_eq!(chat_model(None, Some("claude-opus-5-5")), None);
        assert_eq!(chat_model(None, Some("<synthetic>")), None);
        assert_eq!(chat_model(None, None), None);
        assert_eq!(chat_model(Some("opus"), Some("qwen3.5:9b")).as_deref(), Some("opus"));
    }

    #[test]
    fn cloud_entries_are_hidden_and_context_and_progress_are_read() {
        let tags = json!({ "models": [{ "name": "a:1b", "size": 5 }, { "name": "b:1b", "remote_host": "https://ollama.com" }] });
        assert_eq!(listed(&tags).iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["a:1b"]);
        assert!(has_context("temperature 1\nnum_ctx                        65536"));
        assert!(!has_context("num_ctx 4096"));
        assert!(patched("0.40.26") && patched("0.17.1") && !patched("0.17.0"));
        let mut p = Pull::default();
        progress(&mut p, r#"{"status":"pulling abc","digest":"a","total":10,"completed":4}"#);
        progress(&mut p, r#"{"status":"pulling def","digest":"b","total":2,"completed":2}"#);
        progress(&mut p, r#"{"status":"verifying sha256 digest"}"#);
        assert_eq!((p.done, p.total, p.status.as_str()), (6, 12, "verifying sha256 digest"));
        progress(&mut p, r#"{"error":"pull model manifest: file does not exist"}"#);
        assert!(p.error.contains("manifest"));
        assert_eq!(found(&json!([{ "id": "a/b-GGUF", "downloads": 3 }, { "id": "bad name" }])).len(), 1);
    }

    #[test]
    #[ignore = "downloads a real model through the running Ollama; set JHAROKA_LOCAL_MODEL"]
    fn a_real_model_is_downloaded_prepared_and_listed() {
        let Ok(name) = std::env::var("JHAROKA_LOCAL_MODEL") else { return };
        tauri::async_runtime::block_on(async {
            begin_pull(&name).unwrap();
            let ready = run_pull(name.clone()).await;
            let status = status().await;
            assert!(ready, "{}", status.pull.error);
            assert!(status.models.iter().any(|m| m.name == name && m.ready), "{:?}", status.models);
            assert!(!status.exposed);
            load(&name, true).await.unwrap();
            assert!(super::status().await.models.iter().any(|m| m.name == name && m.loaded));
            load(&name, false).await.unwrap();
            assert!(!search("qwen").await.unwrap().is_empty());
        });
    }
}
