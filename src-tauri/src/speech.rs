use crate::{actions, audio};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const ENGINE_URL: &str = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip";
const ENGINE_SHA256: &str = "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b";
const ENGINE_BYTES: u64 = 9_168_428;
const ENGINE_EXE: &str = "whisper-cli.exe";
const MAX_HINT_CHARS: usize = 240;
const MAX_TRANSCRIPT_CHARS: usize = 4_000;
const TRANSCRIBE_TIMEOUT: Duration = Duration::from_secs(120);
const FRAMES_PER_SECOND: f32 = 50.0;
const MIN_CONTEXT: u32 = 512;
const MAX_CONTEXT: u32 = 1500;
const FIXED_HINTS: [&str; 6] = ["Jharoka", "AgentPulse", "Claude", "Copilot", "Codex", "GitHub"];

pub struct Model {
    pub id: &'static str,
    pub label: &'static str,
    file: &'static str,
    url: &'static str,
    sha256: &'static str,
    bytes: u64,
}

pub const MODELS: [Model; 2] = [
    Model {
        id: "fast",
        label: "Fast (English, 181 MB)",
        file: "ggml-small.en-q5_1.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en-q5_1.bin",
        sha256: "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30",
        bytes: 190_098_681,
    },
    Model {
        id: "accurate",
        label: "More accurate (547 MB)",
        file: "ggml-large-v3-turbo-q5_0.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
        bytes: 574_041_195,
    },
];

pub fn model(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Installing {
    pub what: String,
    pub done: u64,
    pub total: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ModelStatus {
    pub id: &'static str,
    pub label: &'static str,
    pub installed: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Status {
    pub supported: bool,
    pub engine: bool,
    pub models: Vec<ModelStatus>,
    pub installing: Option<Installing>,
    pub error: String,
}

#[derive(Default)]
struct Progress {
    installing: Option<Installing>,
    error: String,
}

#[derive(Clone)]
pub struct Speech {
    dir: PathBuf,
    progress: Arc<Mutex<Progress>>,
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn wanted_member(name: &str) -> bool {
    name == ENGINE_EXE || name == "whisper.dll" || (name.starts_with("ggml") && name.ends_with(".dll"))
}

fn extract_engine(zip_path: &Path, into: &Path) -> Result<usize, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("The speech engine archive is damaged: {e}"))?;
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let mut written = 0;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())) else { continue };
        if entry.is_dir() || !wanted_member(&name) {
            continue;
        }
        let mut bytes = Vec::new();
        entry.by_ref().take(20_000_000).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        std::fs::write(into.join(&name), bytes).map_err(|e| e.to_string())?;
        written += 1;
    }
    if !into.join(ENGINE_EXE).is_file() {
        return Err("The speech engine archive doesn't contain the expected program.".into());
    }
    Ok(written)
}

pub fn hint_prompt(project_names: &[String]) -> String {
    let mut out = String::from("Names:");
    for name in FIXED_HINTS.iter().copied().chain(project_names.iter().map(String::as_str)) {
        let clean: String = name.chars().filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ')).collect();
        let clean = clean.trim();
        if clean.is_empty() || out.chars().count() + clean.chars().count() + 2 > MAX_HINT_CHARS {
            continue;
        }
        out.push(' ');
        out.push_str(clean);
        out.push(',');
    }
    out.trim_end_matches(',').to_string()
}

fn audio_context(samples: usize) -> u32 {
    let seconds = samples as f32 / audio::TARGET_RATE as f32;
    (((seconds * FRAMES_PER_SECOND).ceil() as u32) + 200).clamp(MIN_CONTEXT, MAX_CONTEXT)
}

fn clean_output(stdout: &str) -> String {
    let text = stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    text.chars().take(MAX_TRANSCRIPT_CHARS).collect()
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

impl Speech {
    pub fn new(dir: PathBuf) -> Speech {
        let speech = Speech { dir, progress: Arc::new(Mutex::new(Progress::default())) };
        speech.purge_audio();
        speech
    }

    fn engine_dir(&self) -> PathBuf {
        self.dir.join("engine")
    }

    fn audio_dir(&self) -> PathBuf {
        self.dir.join("audio")
    }

    fn model_path(&self, m: &Model) -> PathBuf {
        self.dir.join("models").join(m.file)
    }

    fn purge_audio(&self) {
        let _ = std::fs::remove_dir_all(self.audio_dir());
    }

    pub fn status(&self) -> Status {
        let progress = self.progress.lock();
        Status {
            supported: cfg!(all(windows, target_arch = "x86_64")),
            engine: self.engine_dir().join(ENGINE_EXE).is_file(),
            models: MODELS.iter().map(|m| ModelStatus { id: m.id, label: m.label, installed: self.model_path(m).is_file() }).collect(),
            installing: progress.as_ref().ok().and_then(|p| p.installing.clone()),
            error: progress.as_ref().map(|p| p.error.clone()).unwrap_or_default(),
        }
    }

    fn set(&self, f: impl FnOnce(&mut Progress)) {
        if let Ok(mut p) = self.progress.lock() {
            f(&mut p);
        }
    }

    pub async fn install(&self, model_id: &str) -> Result<(), String> {
        if !cfg!(all(windows, target_arch = "x86_64")) {
            return Err("Voice input is only available on Windows for now.".into());
        }
        let model = model(model_id).ok_or("Unknown speech model.")?;
        {
            let mut p = self.progress.lock().map_err(|e| e.to_string())?;
            if p.installing.is_some() {
                return Err("A download is already running.".into());
            }
            p.error.clear();
            p.installing = Some(Installing { what: "Preparing".into(), ..Default::default() });
        }
        let result = self.install_parts(model).await;
        self.set(|p| {
            p.installing = None;
            if let Err(e) = &result {
                p.error.clone_from(e);
            }
        });
        result
    }

    async fn install_parts(&self, model: &Model) -> Result<(), String> {
        if !self.engine_dir().join(ENGINE_EXE).is_file() {
            let zip = self.dir.join("engine.zip");
            self.download("the speech engine", ENGINE_URL, ENGINE_SHA256, ENGINE_BYTES, &zip).await?;
            let staging = self.dir.join("engine.tmp");
            let _ = std::fs::remove_dir_all(&staging);
            let extracted = extract_engine(&zip, &staging);
            let _ = std::fs::remove_file(&zip);
            extracted?;
            let _ = std::fs::remove_dir_all(self.engine_dir());
            std::fs::rename(&staging, self.engine_dir()).map_err(|e| e.to_string())?;
        }
        if !self.model_path(model).is_file() {
            self.download(model.label, model.url, model.sha256, model.bytes, &self.model_path(model)).await?;
        }
        Ok(())
    }

    async fn download(&self, what: &str, url: &str, sha256: &str, max_bytes: u64, target: &Path) -> Result<(), String> {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::custom(|attempt| if attempt.url().scheme() == "https" && attempt.previous().len() < 5 { attempt.follow() } else { attempt.stop() }))
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client.get(url).send().await.map_err(|e| format!("Couldn't download {what}: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("Couldn't download {what}: the server answered {}.", response.status()));
        }
        let total = response.content_length().unwrap_or(max_bytes).min(max_bytes);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let part = target.with_extension("part");
        let outcome = self.stream_to(&mut response, &part, what, total, max_bytes, sha256).await;
        if outcome.is_err() {
            let _ = std::fs::remove_file(&part);
            return outcome;
        }
        std::fs::rename(&part, target).map_err(|e| e.to_string())
    }

    async fn stream_to(&self, response: &mut reqwest::Response, part: &Path, what: &str, total: u64, max_bytes: u64, sha256: &str) -> Result<(), String> {
        let mut file = std::fs::File::create(part).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut done = 0u64;
        while let Some(chunk) = response.chunk().await.map_err(|e| format!("The download of {what} stopped: {e}"))? {
            done += chunk.len() as u64;
            if done > max_bytes {
                return Err(format!("The download of {what} is larger than expected."));
            }
            hasher.update(&chunk);
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            self.set(|p| p.installing = Some(Installing { what: what.to_string(), done, total }));
        }
        file.flush().map_err(|e| e.to_string())?;
        if done != max_bytes || to_hex(&hasher.finalize()) != sha256 {
            return Err(format!("The download of {what} did not match its expected checksum, so it was discarded."));
        }
        Ok(())
    }

    pub fn transcribe(&self, model_id: &str, samples: &[i16], project_names: &[String]) -> Result<String, String> {
        let model = model(model_id).ok_or("Unknown speech model.")?;
        let exe = self.engine_dir().join(ENGINE_EXE);
        let model_path = self.model_path(model);
        if !exe.is_file() || !model_path.is_file() {
            return Err("Voice input isn't set up yet. Open Settings and download a speech model.".into());
        }
        std::fs::create_dir_all(self.audio_dir()).map_err(|e| e.to_string())?;
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let wav = TempFile(self.audio_dir().join(format!("{nanos}.wav")));
        std::fs::write(&wav.0, audio::wav_bytes(samples)).map_err(|e| e.to_string())?;
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().min(8)).to_string();
        let hint = hint_prompt(project_names);
        let context = audio_context(samples.len()).to_string();
        let args = [
            "-m",
            &model_path.to_string_lossy(),
            "-f",
            &wav.0.to_string_lossy(),
            "-l",
            "en",
            "-nt",
            "-np",
            "-t",
            &threads,
            "-bs",
            "1",
            "-bo",
            "1",
            "-ac",
            &context,
            "--prompt",
            &hint,
        ];
        let (ok, stdout, stderr) = actions::run_tool(&exe, &args, TRANSCRIBE_TIMEOUT)?;
        if !ok {
            return Err(stderr.lines().next().unwrap_or("The speech engine failed.").chars().take(200).collect());
        }
        Ok(clean_output(&stdout))
    }

    pub fn remove_models(&self) -> Result<(), String> {
        for dir in [self.engine_dir(), self.dir.join("models")] {
            if dir.exists() {
                std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-speech-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn zip_with(path: &Path, entries: &[(&str, &[u8])]) {
        let mut writer = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, data) in entries {
            writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn checksums_are_lowercase_hex() {
        assert_eq!(to_hex(&Sha256::digest(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn pinned_sizes_are_exact_not_rounded() {
        assert_eq!(ENGINE_BYTES, 9_168_428);
        assert_eq!((MODELS[0].bytes, MODELS[1].bytes), (190_098_681, 574_041_195));
    }

    #[test]
    fn pinned_values_look_like_sha256() {
        for hash in [ENGINE_SHA256, MODELS[0].sha256, MODELS[1].sha256] {
            assert_eq!(hash.len(), 64);
            assert!(hash.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        }
        assert!(ENGINE_URL.starts_with("https://") && MODELS.iter().all(|m| m.url.starts_with("https://")));
        assert!(model("fast").is_some() && model("accurate").is_some() && model("../x").is_none());
    }

    #[test]
    fn only_the_engine_files_are_unpacked() {
        let dir = scratch("unzip");
        let archive = dir.join("a.zip");
        zip_with(
            &archive,
            &[
                ("Release/whisper-cli.exe", b"exe"),
                ("Release/whisper.dll", b"dll"),
                ("Release/ggml-base.dll", b"g"),
                ("Release/whisper-server.exe", b"no"),
                ("Release/SDL2.dll", b"no"),
                ("../escape.dll", b"no"),
                ("Release/nested/ggml-cpu-x64.dll", b"nested"),
            ],
        );
        let out = dir.join("out");
        assert_eq!(extract_engine(&archive, &out).unwrap(), 4);
        let mut names: Vec<String> = std::fs::read_dir(&out).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["ggml-base.dll", "ggml-cpu-x64.dll", "whisper-cli.exe", "whisper.dll"]);
        assert!(!dir.join("escape.dll").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_archive_without_the_program_is_rejected() {
        let dir = scratch("noexe");
        let archive = dir.join("a.zip");
        zip_with(&archive, &[("Release/whisper.dll", b"dll")]);
        assert!(extract_engine(&archive, &dir.join("out")).is_err());
        std::fs::write(&archive, b"not a zip").unwrap();
        assert!(extract_engine(&archive, &dir.join("out2")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_hint_lists_names_without_odd_characters_and_stays_short() {
        let names = vec!["api-server".to_string(), "--evil\"; rm".to_string(), "x".repeat(500)];
        let hint = hint_prompt(&names);
        assert!(hint.starts_with("Names: Jharoka, AgentPulse"));
        assert!(hint.contains("api-server"));
        assert!(!hint.contains('"') && !hint.contains(';'));
        assert!(hint.chars().count() <= MAX_HINT_CHARS);
    }

    #[test]
    fn short_clips_use_a_small_audio_window() {
        assert_eq!(audio_context(0), MIN_CONTEXT);
        assert_eq!(audio_context(16_000 * 3), 512);
        assert_eq!(audio_context(16_000 * 10), 700);
        assert_eq!(audio_context(16_000 * 60), MAX_CONTEXT);
    }

    #[test]
    fn engine_output_becomes_one_line() {
        assert_eq!(clean_output("  Open Jharoka\n\n and fix it \n"), "Open Jharoka and fix it");
        assert_eq!(clean_output(""), "");
    }

    #[test]
    fn a_fresh_install_reports_nothing_installed_and_audio_is_purged() {
        let dir = scratch("status");
        std::fs::create_dir_all(dir.join("audio")).unwrap();
        std::fs::write(dir.join("audio").join("left-over.wav"), b"x").unwrap();
        let speech = Speech::new(dir.clone());
        assert!(!dir.join("audio").exists());
        let status = speech.status();
        assert!(!status.engine && status.models.iter().all(|m| !m.installed) && status.installing.is_none());
        assert!(speech.transcribe("fast", &[0; 10], &[]).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
