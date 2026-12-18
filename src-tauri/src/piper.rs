use crate::{actions, download};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const ENGINE_URL: &str = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";
const ENGINE_SHA256: &str = "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea";
const ENGINE_BYTES: u64 = 22_477_236;
const ENGINE_EXE: &str = "piper.exe";
const DATA_DIR: &str = "espeak-ng-data";
const MAX_ENTRY_BYTES: u64 = 12_000_000;
const MAX_TOTAL_BYTES: u64 = 80_000_000;
const VOICE_TAG: &str = "r9f8006";
const SYNTH_TIMEOUT: Duration = Duration::from_secs(30);
const BASE_LENGTH_SCALE: f32 = 1.0;
const SPEED_STEP: f32 = 0.06;

pub struct Voice {
    pub id: &'static str,
    pub label: &'static str,
    model: &'static str,
    model_url: &'static str,
    model_sha256: &'static str,
    model_bytes: u64,
    config_url: &'static str,
    config_sha256: &'static str,
    config_bytes: u64,
}

pub const VOICES: [Voice; 6] = [
    Voice {
        id: "amy",
        label: "Amy (woman, calm)",
        model: "en_US-amy-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_US/amy/medium/en_US-amy-medium.onnx",
        model_sha256: "b3a6e47b57b8c7fbe6a0ce2518161a50f59a9cdd8a50835c02cb02bdd6206c18",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_US/amy/medium/en_US-amy-medium.onnx.json",
        config_sha256: "95a23eb4d42909d38df73bb9ac7f45f597dbfcde2d1bf9526fdeaf5466977d77",
        config_bytes: 4_882,
    },
    Voice {
        id: "ryan",
        label: "Ryan (man, steady)",
        model: "en_US-ryan-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_US/ryan/medium/en_US-ryan-medium.onnx",
        model_sha256: "abf4c274862564ed647ba0d2c47f8ee7c9b717d27bdad9219100eb310db4047a",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json",
        config_sha256: "44034c056cb15681b2ad494307c7f3f2e4499d1253c700c711fa0a4607ffe78d",
        config_bytes: 4_883,
    },
    Voice {
        id: "jenny",
        label: "Jenny (woman, Irish-English)",
        model: "en_GB-jenny_dioco-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/jenny_dioco/medium/en_GB-jenny_dioco-medium.onnx",
        model_sha256: "469c630d209e139dd392a66bf4abde4ab86390a0269c1e47b4e5d7ce81526b01",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/jenny_dioco/medium/en_GB-jenny_dioco-medium.onnx.json",
        config_sha256: "a9a7a93a317c9a3cb6563e37eb057df9ef09c06188a8a4341b0fcb58cba54dd4",
        config_bytes: 4_895,
    },
    Voice {
        id: "alba",
        label: "Alba (woman, Scottish)",
        model: "en_GB-alba-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/alba/medium/en_GB-alba-medium.onnx",
        model_sha256: "401369c4a81d09fdd86c32c5c864440811dbdcc66466cde2d64f7133a66ad03b",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json",
        config_sha256: "aa965a2f02ecced632c2694e1fc72bbff6d65f265fab567ca945918c73dd89f4",
        config_bytes: 4_888,
    },
    Voice {
        id: "alan",
        label: "Alan (man, British)",
        model: "en_GB-alan-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/alan/medium/en_GB-alan-medium.onnx",
        model_sha256: "0a309668932205e762801f1efc2736cd4b0120329622adf62be09e56339d3330",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/alan/medium/en_GB-alan-medium.onnx.json",
        config_sha256: "c0f0d124e5895c00e7c03b35dcc8287f319a6998a365b182deb5c8e752ee8c1e",
        config_bytes: 4_888,
    },
    Voice {
        id: "northern",
        label: "Northern (man, English)",
        model: "en_GB-northern_english_male-medium",
        model_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium.onnx",
        model_sha256: "57a219ae8e638873db7d18893304be5069c42868f392bb95c3ff17f0690d0689",
        model_bytes: 63_201_294,
        config_url: "https://huggingface.co/rhasspy/piper-voices/resolve/9f800697ad9dfc9533f9e6191d04da0ecdd204f5/en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium.onnx.json",
        config_sha256: "69557ed3d974463453e9b0c09dd99a7ed0e52b8b87b64b357dbeeb2540a97d47",
        config_bytes: 4_847,
    },
];

pub fn voice(id: &str) -> Option<&'static Voice> {
    VOICES.iter().find(|v| v.id == id)
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Installing {
    pub what: String,
    pub done: u64,
    pub total: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoiceStatus {
    pub id: &'static str,
    pub label: &'static str,
    pub installed: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Status {
    pub supported: bool,
    pub engine: bool,
    pub voices: Vec<VoiceStatus>,
    pub installing: Option<Installing>,
    pub error: String,
}

#[derive(Default)]
struct Progress {
    installing: Option<Installing>,
    error: String,
    failure: String,
}

#[derive(Clone)]
pub struct Piper {
    dir: PathBuf,
    progress: Arc<Mutex<Progress>>,
}

fn wanted_member(relative: &Path) -> bool {
    let parts: Vec<String> = relative.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
    match parts.as_slice() {
        [name] => name == ENGINE_EXE || name == "libtashkeel_model.ort" || name.ends_with(".dll"),
        [dir, ..] => dir == DATA_DIR,
        [] => false,
    }
}

fn extract_engine(zip_path: &Path, into: &Path) -> Result<usize, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("The voice engine archive is damaged: {e}"))?;
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let (mut written, mut total) = (0, 0u64);
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(path) = entry.enclosed_name() else { continue };
        let Ok(relative) = path.strip_prefix("piper").map(Path::to_path_buf) else { continue };
        if entry.is_dir() || !wanted_member(&relative) {
            continue;
        }
        let mut bytes = Vec::new();
        entry.by_ref().take(MAX_ENTRY_BYTES + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        total += bytes.len() as u64;
        if bytes.len() as u64 > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES {
            return Err("The voice engine archive is larger than expected.".into());
        }
        let target = into.join(&relative);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(target, bytes).map_err(|e| e.to_string())?;
        written += 1;
    }
    if !into.join(ENGINE_EXE).is_file() || !into.join(DATA_DIR).is_dir() {
        return Err("The voice engine archive doesn't contain the expected files.".into());
    }
    Ok(written)
}

pub fn failure_text(code: Option<i32>, stderr: &str) -> String {
    let tail: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let last: String = tail.iter().rev().take(3).rev().copied().collect::<Vec<_>>().join(" | ").chars().take(300).collect();
    let how = code.map_or("was stopped".to_string(), |c| format!("exited with code {c}"));
    if last.is_empty() { format!("The voice engine {how} and gave no reason.") } else { format!("The voice engine {how}: {last}") }
}

pub fn length_scale(rate: i32) -> f32 {
    (BASE_LENGTH_SCALE - rate.clamp(-10, 10) as f32 * SPEED_STEP).clamp(0.5, 1.6)
}

impl Piper {
    pub fn new(dir: PathBuf) -> Piper {
        let piper = Piper { dir, progress: Arc::new(Mutex::new(Progress::default())) };
        let _ = std::fs::remove_dir_all(piper.audio_dir());
        piper
    }

    fn engine_dir(&self) -> PathBuf {
        self.dir.join("engine")
    }

    fn audio_dir(&self) -> PathBuf {
        self.dir.join("audio")
    }

    fn voice_path(&self, v: &Voice, extension: &str) -> PathBuf {
        self.dir.join("voices").join(format!("{}.{VOICE_TAG}.{extension}", v.model))
    }

    fn remove_incompatible(&self, v: &Voice) {
        for extension in ["onnx", "onnx.json"] {
            let _ = std::fs::remove_file(self.dir.join("voices").join(format!("{}.{extension}", v.model)));
        }
    }

    fn voice_ready(&self, v: &Voice) -> bool {
        self.voice_path(v, "onnx").is_file() && self.voice_path(v, "onnx.json").is_file()
    }

    pub fn ready(&self, voice_id: &str) -> bool {
        voice(voice_id).is_some_and(|v| self.voice_ready(v)) && self.engine_dir().join(ENGINE_EXE).is_file()
    }

    pub fn status(&self) -> Status {
        let progress = self.progress.lock();
        Status {
            supported: cfg!(all(windows, target_arch = "x86_64")),
            engine: self.engine_dir().join(ENGINE_EXE).is_file(),
            voices: VOICES.iter().map(|v| VoiceStatus { id: v.id, label: v.label, installed: self.voice_ready(v) }).collect(),
            installing: progress.as_ref().ok().and_then(|p| p.installing.clone()),
            error: progress.as_ref().map(|p| if p.error.is_empty() { p.failure.clone() } else { p.error.clone() }).unwrap_or_default(),
        }
    }

    fn set(&self, f: impl FnOnce(&mut Progress)) {
        if let Ok(mut p) = self.progress.lock() {
            f(&mut p);
        }
    }

    pub async fn install(&self, voice_id: &str) -> Result<(), String> {
        if !cfg!(all(windows, target_arch = "x86_64")) {
            return Err("Natural voices are only available on Windows for now.".into());
        }
        let voice = voice(voice_id).ok_or("Unknown voice.")?;
        {
            let mut p = self.progress.lock().map_err(|e| e.to_string())?;
            if p.installing.is_some() {
                return Err("A download is already running.".into());
            }
            p.error.clear();
            p.installing = Some(Installing { what: "Preparing".into(), ..Default::default() });
        }
        let result = self.install_parts(voice).await;
        self.set(|p| {
            p.installing = None;
            if let Err(e) = &result {
                p.error.clone_from(e);
            }
        });
        result
    }

    async fn fetch(&self, what: &str, url: &str, sha256: &str, bytes: u64, target: &Path) -> Result<(), String> {
        let label = what.to_string();
        download::fetch(what, url, sha256, bytes, target, &|done, total| self.set(|p| p.installing = Some(Installing { what: label.clone(), done, total }))).await
    }

    async fn install_parts(&self, v: &Voice) -> Result<(), String> {
        if !self.engine_dir().join(ENGINE_EXE).is_file() {
            let zip = self.dir.join("engine.zip");
            self.fetch("the voice engine", ENGINE_URL, ENGINE_SHA256, ENGINE_BYTES, &zip).await?;
            let staging = self.dir.join("engine.tmp");
            let _ = std::fs::remove_dir_all(&staging);
            let extracted = extract_engine(&zip, &staging);
            let _ = std::fs::remove_file(&zip);
            extracted?;
            let _ = std::fs::remove_dir_all(self.engine_dir());
            std::fs::rename(&staging, self.engine_dir()).map_err(|e| e.to_string())?;
        }
        self.remove_incompatible(v);
        if !self.voice_path(v, "onnx.json").is_file() {
            self.fetch(v.label, v.config_url, v.config_sha256, v.config_bytes, &self.voice_path(v, "onnx.json")).await?;
        }
        if !self.voice_path(v, "onnx").is_file() {
            self.fetch(v.label, v.model_url, v.model_sha256, v.model_bytes, &self.voice_path(v, "onnx")).await?;
        }
        Ok(())
    }

    pub fn synthesize(&self, voice_id: &str, text: &str, rate: i32) -> Result<PathBuf, String> {
        let v = voice(voice_id).ok_or("Unknown voice.")?;
        if !self.ready(voice_id) {
            return Err("That voice isn't downloaded yet.".into());
        }
        std::fs::create_dir_all(self.audio_dir()).map_err(|e| e.to_string())?;
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let wav = self.audio_dir().join(format!("{nanos}.wav"));
        let engine = self.engine_dir();
        let scale = format!("{:.2}", length_scale(rate));
        let model = self.voice_path(v, "onnx").to_string_lossy().into_owned();
        let config = self.voice_path(v, "onnx.json").to_string_lossy().into_owned();
        let data = engine.join(DATA_DIR).to_string_lossy().into_owned();
        let output = wav.to_string_lossy().into_owned();
        let args = ["--model", &model, "--config", &config, "--espeak_data", &data, "--output_file", &output, "--length_scale", &scale];
        let outcome = actions::run_with_input(&engine.join(ENGINE_EXE), &args, &engine, &format!("{}\n", text.replace('\n', " ")), SYNTH_TIMEOUT);
        let failure = match &outcome {
            Err(e) => Some(format!("The voice engine couldn't start: {e}")),
            Ok(done) if !done.ok || !wav.is_file() => Some(failure_text(done.code, &done.stderr)),
            Ok(_) => None,
        };
        self.set(|p| p.failure = failure.clone().unwrap_or_default());
        if let Some(message) = failure {
            let _ = std::fs::remove_file(&wav);
            return Err(message);
        }
        Ok(wav)
    }

    pub fn remove(&self) -> Result<(), String> {
        for dir in [self.engine_dir(), self.dir.join("voices")] {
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

    const VOICE_REVISION: &str = "9f800697ad9dfc9533f9e6191d04da0ecdd204f5";
    use std::io::Write;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("jharoka-piper-{name}-{}", std::process::id()));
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
    fn pinned_values_are_complete_and_https() {
        for hash in [ENGINE_SHA256].into_iter().chain(VOICES.iter().flat_map(|v| [v.model_sha256, v.config_sha256])) {
            assert_eq!(hash.len(), 64);
            assert!(hash.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        }
        assert!(ENGINE_URL.starts_with("https://") && VOICES.iter().all(|v| v.model_url.starts_with("https://") && v.config_url.starts_with("https://")));
        assert!(voice("amy").is_some() && voice("ryan").is_some() && voice("../x").is_none());
        assert_eq!(ENGINE_BYTES, 22_477_236);
        for v in &VOICES {
            assert!(v.model_url.contains(VOICE_REVISION) && v.config_url.contains(VOICE_REVISION), "{}", v.id);
            assert_eq!((v.model_bytes, v.config_bytes > 4_000), (63_201_294, true));
        }
    }

    #[test]
    fn only_the_engine_files_are_unpacked_and_paths_cannot_escape() {
        let dir = scratch("unzip");
        let archive = dir.join("a.zip");
        zip_with(
            &archive,
            &[
                ("piper/piper.exe", b"exe"),
                ("piper/espeak-ng.dll", b"dll"),
                ("piper/libtashkeel_model.ort", b"ort"),
                ("piper/espeak-ng-data/phondata", b"data"),
                ("piper/espeak-ng-data/voices/en/en-us", b"voice"),
                ("piper/pkgconfig/espeak.pc", b"no"),
                ("piper/readme.txt", b"no"),
                ("piper/nested/other.dll", b"no"),
                ("other/piper.exe", b"no"),
                ("../escape.dll", b"no"),
                ("piper/../../escape2.dll", b"no"),
            ],
        );
        let out = dir.join("out");
        assert_eq!(extract_engine(&archive, &out).unwrap(), 5);
        assert!(out.join("piper.exe").is_file() && out.join("espeak-ng.dll").is_file());
        assert_eq!(std::fs::read(out.join("espeak-ng-data").join("voices").join("en").join("en-us")).unwrap(), b"voice");
        assert!(!out.join("readme.txt").exists() && !out.join("pkgconfig").exists() && !out.join("nested").exists());
        assert!(!dir.join("escape.dll").exists() && !dir.join("escape2.dll").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_archive_missing_the_program_or_the_data_is_rejected() {
        let dir = scratch("incomplete");
        let archive = dir.join("a.zip");
        zip_with(&archive, &[("piper/espeak-ng.dll", b"dll")]);
        assert!(extract_engine(&archive, &dir.join("one")).is_err());
        zip_with(&archive, &[("piper/piper.exe", b"exe")]);
        assert!(extract_engine(&archive, &dir.join("two")).is_err());
        std::fs::write(&archive, b"not a zip").unwrap();
        assert!(extract_engine(&archive, &dir.join("three")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failure_names_the_exit_code_and_the_last_lines_of_the_engine() {
        assert_eq!(failure_text(Some(1), "loading\n\nerror: no such file\nabort"), "The voice engine exited with code 1: loading | error: no such file | abort");
        assert_eq!(failure_text(None, ""), "The voice engine was stopped and gave no reason.");
        assert_eq!(failure_text(Some(-1073741515), "  \n"), "The voice engine exited with code -1073741515 and gave no reason.");
        assert!(failure_text(Some(1), &"x".repeat(5000)).chars().count() < 400);
    }

    #[test]
    fn the_speed_setting_maps_to_a_sane_length_scale() {
        assert_eq!(length_scale(0), 1.0);
        assert!(length_scale(5) < 1.0 && length_scale(-5) > 1.0);
        assert!((0.5..=1.6).contains(&length_scale(100)) && (0.5..=1.6).contains(&length_scale(-100)));
    }

    #[test]
    fn voices_from_the_incompatible_release_are_ignored_and_cleaned_up() {
        let dir = scratch("stale");
        std::fs::create_dir_all(dir.join("voices")).unwrap();
        let v = voice("amy").unwrap();
        for old in ["en_US-amy-medium.onnx", "en_US-amy-medium.onnx.json"] {
            std::fs::write(dir.join("voices").join(old), b"old").unwrap();
        }
        let piper = Piper::new(dir.clone());
        assert!(!piper.voice_ready(v));
        piper.remove_incompatible(v);
        assert!(std::fs::read_dir(dir.join("voices")).unwrap().next().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn nothing_is_installed_at_first_and_left_over_audio_is_removed() {
        let dir = scratch("status");
        std::fs::create_dir_all(dir.join("audio")).unwrap();
        std::fs::write(dir.join("audio").join("old.wav"), b"x").unwrap();
        let piper = Piper::new(dir.clone());
        assert!(!dir.join("audio").exists());
        let status = piper.status();
        assert!(!status.engine && status.voices.iter().all(|v| !v.installed) && status.installing.is_none());
        assert!(!piper.ready("amy"));
        assert!(piper.synthesize("amy", "hello", 0).is_err());
        assert!(piper.synthesize("nobody", "hello", 0).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
