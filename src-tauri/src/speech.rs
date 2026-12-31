use crate::{actions, audio, download};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const ENGINE_URL: &str = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip";
const ENGINE_SHA256: &str = "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b";
const ENGINE_BYTES: u64 = 9_168_428;
const ENGINE_EXE: &str = "whisper-cli.exe";
const GPU_ID: &str = "gpu";
const GPU_URL: &str = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip";
const GPU_SHA256: &str = "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039";
const GPU_BYTES: u64 = 735_571_214;
const GPU_FILES: [&str; 3] = ["cublas64_12.dll", "cublasLt64_12.dll", "cudart64_12.dll"];
const MAX_MEMBER_BYTES: u64 = 800_000_000;
const MAX_HINT_CHARS: usize = 240;
const TRANSCRIBE_BASE: Duration = Duration::from_secs(120);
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

pub const MODELS: [Model; 3] = [
    Model {
        id: "fast",
        label: "Fast (English, 181 MB)",
        file: "ggml-small.en-q5_1.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en-q5_1.bin",
        sha256: "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30",
        bytes: 190_098_681,
    },
    Model {
        id: "preview",
        label: "Live words (English, 31 MB)",
        file: "ggml-tiny.en-q5_1.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin",
        sha256: "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b",
        bytes: 32_166_155,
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
    pub gpu_supported: bool,
    pub gpu: bool,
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
    ready: Arc<Mutex<Option<(&'static str, actions::Piped)>>>,
}

fn wanted_member(name: &str) -> bool {
    name == ENGINE_EXE || name == "whisper.dll" || (name.starts_with("ggml") && name.ends_with(".dll"))
}

fn wanted_gpu_member(name: &str) -> bool {
    wanted_member(name) || GPU_FILES.contains(&name)
}

fn nvidia_driver() -> bool {
    cfg!(all(windows, target_arch = "x86_64")) && std::env::var_os("SystemRoot").is_some_and(|root| Path::new(&root).join("System32").join("nvcuda.dll").is_file())
}

fn extract_engine(zip_path: &Path, into: &Path, wanted: fn(&str) -> bool) -> Result<usize, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("The speech engine archive is damaged: {e}"))?;
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let mut written = 0;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())) else { continue };
        if entry.is_dir() || !wanted(&name) {
            continue;
        }
        let mut file = std::fs::File::create(into.join(&name)).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry.by_ref().take(MAX_MEMBER_BYTES), &mut file).map_err(|e| e.to_string())?;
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

fn threads() -> String {
    std::thread::available_parallelism().map_or(4, |n| n.get().min(8)).to_string()
}

fn timeout(samples: usize) -> Duration {
    TRANSCRIBE_BASE + Duration::from_secs(samples as u64 / 16_000)
}

const GPU_NEEDS_MIB: u64 = 1200;

fn enough_free(smi: &str) -> bool {
    smi.lines().next().and_then(|l| l.trim().parse::<u64>().ok()).is_none_or(|mib| mib >= GPU_NEEDS_MIB)
}

fn clean_output(stdout: &str) -> String {
    stdout.lines().map(|l| l.trim()).map(|l| l.split_once(']').filter(|(stamp, _)| stamp.starts_with('[') && stamp.contains("-->")).map_or(l, |(_, words)| words.trim())).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ")
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

impl Speech {
    pub fn new(dir: PathBuf) -> Speech {
        let speech = Speech { dir, progress: Arc::new(Mutex::new(Progress::default())), ready: Arc::default() };
        speech.purge_audio();
        speech
    }

    fn engine_dir(&self) -> PathBuf {
        self.dir.join("engine")
    }

    fn audio_dir(&self) -> PathBuf {
        self.dir.join("audio")
    }

    fn gpu_dir(&self) -> PathBuf {
        self.dir.join("engine-gpu")
    }

    pub fn has_gpu(&self) -> bool {
        self.gpu_dir().join(ENGINE_EXE).is_file()
    }

    pub fn live_uses(&self, model_id: &str) -> bool {
        self.has_gpu() && self.has_model(model_id) && self.card_has_room()
    }

    pub fn card_has_room(&self) -> bool {
        static SEEN: Mutex<Option<(std::time::Instant, bool)>> = Mutex::new(None);
        let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, room)) = seen.filter(|(at, _)| at.elapsed() < Duration::from_secs(10)) {
            return room;
        }
        let smi = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default()).join("System32").join("nvidia-smi.exe");
        let room = actions::run_tool(&smi, &["--query-gpu=memory.free", "--format=csv,noheader,nounits"], Duration::from_secs(2)).map_or(true, |(ok, out, _)| !ok || enough_free(&out));
        *seen = Some((std::time::Instant::now(), room));
        room
    }

    pub fn has_model(&self, id: &str) -> bool {
        model(id).is_some_and(|m| self.model_path(m).is_file())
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
            gpu_supported: nvidia_driver(),
            gpu: self.has_gpu(),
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
        let model = if model_id == GPU_ID { None } else { Some(model(model_id).ok_or("Unknown speech model.")?) };
        {
            let mut p = self.progress.lock().map_err(|e| e.to_string())?;
            if p.installing.is_some() {
                return Err("A download is already running.".into());
            }
            p.error.clear();
            p.installing = Some(Installing { what: "Preparing".into(), ..Default::default() });
        }
        let result = match model {
            Some(model) => self.install_parts(model).await,
            None => self.install_gpu().await,
        };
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
            let extracted = extract_engine(&zip, &staging, wanted_member);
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

    async fn install_gpu(&self) -> Result<(), String> {
        if self.has_gpu() {
            return Ok(());
        }
        let zip = self.dir.join("engine-gpu.zip");
        self.download("the graphics card engine", GPU_URL, GPU_SHA256, GPU_BYTES, &zip).await?;
        let (staging, target) = (self.dir.join("engine-gpu.tmp"), self.gpu_dir());
        tauri::async_runtime::spawn_blocking(move || {
            let _ = std::fs::remove_dir_all(&staging);
            let extracted = extract_engine(&zip, &staging, wanted_gpu_member);
            let _ = std::fs::remove_file(&zip);
            extracted?;
            let _ = std::fs::remove_dir_all(&target);
            std::fs::rename(&staging, &target).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    async fn download(&self, what: &str, url: &str, sha256: &str, exact_bytes: u64, target: &Path) -> Result<(), String> {
        let label = what.to_string();
        download::fetch(what, url, sha256, exact_bytes, target, &|done, total| self.set(|p| p.installing = Some(Installing { what: label.clone(), done, total }))).await
    }

    fn start_gpu(&self, model: &'static Model, project_names: &[String]) -> Option<actions::Piped> {
        let exe = self.gpu_dir().join(ENGINE_EXE);
        let model_path = self.model_path(model);
        if !exe.is_file() || !model_path.is_file() || !self.card_has_room() {
            return None;
        }
        let hint = hint_prompt(project_names);
        actions::start_piped(&exe, &["-m", &model_path.to_string_lossy(), "-f", "-", "-otxt", "-l", "en", "-np", "-t", &threads(), "-bs", "1", "-bo", "1", "--prompt", &hint]).ok()
    }

    /// Loads the model on the graphics card ahead of the audio, so only the transcription is left to wait for.
    pub fn prime(&self, model_id: &str, project_names: &[String]) {
        let Some(model) = model(model_id) else { return };
        let mut ready = self.ready.lock().unwrap_or_else(|e| e.into_inner());
        if ready.as_ref().is_none_or(|(id, _)| *id != model.id) {
            *ready = self.start_gpu(model, project_names).map(|p| (model.id, p));
        }
    }

    pub fn rest(&self) {
        *self.ready.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn on_gpu(&self, model: &'static Model, samples: &[i16], project_names: &[String], again: bool) -> Option<String> {
        let loaded = self.ready.lock().unwrap_or_else(|e| e.into_inner()).take().filter(|(id, _)| *id == model.id).map(|(_, p)| p);
        let engine = loaded.or_else(|| self.start_gpu(model, project_names))?;
        let done = engine.finish(audio::wav_bytes(samples), timeout(samples.len()));
        if again {
            self.prime(model.id, project_names);
        }
        match done {
            Ok((true, stdout, _)) => Some(clean_output(&stdout)),
            _ => None,
        }
    }

    /// One pass of the live words. The next engine starts loading once this one is done, so two never compete for the card.
    pub fn live(&self, model_id: &str, samples: &[i16], project_names: &[String]) -> Option<String> {
        self.on_gpu(model(model_id)?, samples, project_names, true)
    }

    pub fn transcribe(&self, model_id: &str, samples: &[i16], project_names: &[String]) -> Result<String, String> {
        let model = model(model_id).ok_or("Unknown speech model.")?;
        if let Some(text) = self.on_gpu(model, samples, project_names, false) {
            return Ok(text);
        }
        let exe = self.engine_dir().join(ENGINE_EXE);
        let model_path = self.model_path(model);
        if !exe.is_file() || !model_path.is_file() {
            return Err("Voice input isn't set up yet. Open Settings and download a speech model.".into());
        }
        std::fs::create_dir_all(self.audio_dir()).map_err(|e| e.to_string())?;
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let wav = TempFile(self.audio_dir().join(format!("{nanos}.wav")));
        std::fs::write(&wav.0, audio::wav_bytes(samples)).map_err(|e| e.to_string())?;
        let threads = threads();
        let hint = hint_prompt(project_names);
        let context = audio_context(samples.len()).to_string();
        let args = [
            "-m",
            &model_path.to_string_lossy(),
            "-f",
            &wav.0.to_string_lossy(),
            "-l",
            "en",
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
        let (ok, stdout, stderr) = actions::run_tool(&exe, &args, timeout(samples.len()))?;
        if !ok {
            return Err(stderr.lines().next().unwrap_or("The speech engine failed.").chars().take(200).collect());
        }
        Ok(clean_output(&stdout))
    }

    pub fn remove_models(&self) -> Result<(), String> {
        self.rest();
        for dir in [self.engine_dir(), self.gpu_dir(), self.dir.join("models")] {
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
    use std::io::Write;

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
    fn timestamps_are_stripped_from_what_was_heard() {
        assert_eq!(clean_output("\n[00:00:00.000 --> 00:00:04.160]   One.\n[00:00:06.160 --> 00:00:10.000]   Two.\nThree.\n"), "One. Two. Three.");
    }

    #[test]
    fn pinned_sizes_are_exact_not_rounded() {
        assert_eq!(ENGINE_BYTES, 9_168_428);
        assert_eq!((MODELS[0].bytes, MODELS[1].bytes, MODELS[2].bytes), (190_098_681, 32_166_155, 574_041_195));
    }

    #[test]
    fn pinned_values_look_like_sha256() {
        for hash in [ENGINE_SHA256, MODELS[0].sha256, MODELS[1].sha256, MODELS[2].sha256] {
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
        assert_eq!(extract_engine(&archive, &out, wanted_member).unwrap(), 4);
        let mut names: Vec<String> = std::fs::read_dir(&out).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["ggml-base.dll", "ggml-cpu-x64.dll", "whisper-cli.exe", "whisper.dll"]);
        assert!(!dir.join("escape.dll").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_gpu_engine_also_takes_the_cuda_libraries_and_nothing_else() {
        assert!(GPU_FILES.iter().all(|f| wanted_gpu_member(f) && !wanted_member(f)));
        assert!(wanted_gpu_member("ggml-cuda.dll") && wanted_gpu_member("whisper-cli.exe"));
        assert!(!wanted_gpu_member("whisper-server.exe") && !wanted_gpu_member("nvrtc64_120_0.dll"));
        assert_eq!(GPU_SHA256.len(), 64);
    }

    #[test]
    #[ignore = "needs a downloaded GPU engine: JHAROKA_SPEECH_DIR and JHAROKA_WAV"]
    fn real_gpu_transcription() {
        let speech = Speech::new(PathBuf::from(std::env::var("JHAROKA_SPEECH_DIR").unwrap()));
        let samples: Vec<i16> = std::fs::read(std::env::var("JHAROKA_WAV").unwrap()).unwrap()[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        speech.prime("fast", &[]);
        std::thread::sleep(Duration::from_secs(3));
        let started = std::time::Instant::now();
        let first = speech.live("fast", &samples, &[]).expect("the GPU engine answered");
        println!("preloaded {:?}: {first}", started.elapsed());
        let started = std::time::Instant::now();
        assert_eq!(speech.transcribe("fast", &samples, &[]).unwrap(), first);
        println!("next, part loaded {:?}", started.elapsed());
        speech.rest();
    }

    #[test]
    fn an_archive_without_the_program_is_rejected() {
        let dir = scratch("noexe");
        let archive = dir.join("a.zip");
        zip_with(&archive, &[("Release/whisper.dll", b"dll")]);
        assert!(extract_engine(&archive, &dir.join("out"), wanted_member).is_err());
        std::fs::write(&archive, b"not a zip").unwrap();
        assert!(extract_engine(&archive, &dir.join("out2"), wanted_member).is_err());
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
    fn a_full_card_is_left_to_whoever_fills_it() {
        assert!(!enough_free("472\r\n") && enough_free("6100\n") && enough_free("[N/A]"));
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
