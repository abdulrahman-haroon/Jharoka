use crate::actions;
use crate::events::{Alert, AlertKind};
use crate::piper::Piper;
use crate::settings::SpeakSettings;
use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const MAX_SPOKEN_CHARS: usize = 240;
const MAX_REPLY_CHARS: usize = 320;
const CODE_RATIO: f32 = 0.25;

#[derive(Default, Clone)]
pub struct Tts {
    speaking: Arc<Mutex<Option<u32>>>,
    generation: Arc<AtomicU64>,
    synthesizing: Arc<AtomicBool>,
    asked: Arc<Mutex<Option<std::time::Instant>>>,
}

const ASK_GAP: std::time::Duration = std::time::Duration::from_secs(60);

/// Makes a wav file quieter in place. Only the plain 16-bit PCM wav Piper writes is touched.
pub fn scale_wav(path: &std::path::Path, volume: i32) {
    let volume = volume.clamp(0, 100);
    if volume >= 100 {
        return;
    }
    let Ok(mut bytes) = std::fs::read(path) else { return };
    if bytes.len() <= 44 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return;
    }
    for pair in bytes[44..].chunks_exact_mut(2) {
        let sample = i16::from_le_bytes([pair[0], pair[1]]);
        pair.copy_from_slice(&((i32::from(sample) * volume / 100) as i16).to_le_bytes());
    }
    let _ = std::fs::write(path, bytes);
}

pub fn sanitize(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace() {
        let word = word.trim_matches(|c: char| matches!(c, '`' | '*' | '#' | '_' | '>' | '|'));
        let word = if word.starts_with("http://") || word.starts_with("https://") { "a link" } else { word };
        if word.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.extend(word.chars().filter(|c| !c.is_control() && !matches!(c, '`' | '*' | '#')));
    }
    if out.chars().count() <= MAX_SPOKEN_CHARS {
        return out;
    }
    let cut: String = out.chars().take(MAX_SPOKEN_CHARS).collect();
    match cut.rfind(['.', '!', '?']) {
        Some(end) if end > MAX_SPOKEN_CHARS / 3 => cut[..=end].to_string(),
        _ => format!("{}…", cut.trim_end()),
    }
}

pub fn alert_line(alert: &Alert) -> Option<String> {
    let project = if alert.project.is_empty() { "A session" } else { alert.project.as_str() };
    match alert.kind {
        AlertKind::Done => Some(format!("{project} finished.")),
        AlertKind::NeedsYou if alert.title.contains("say allow") => Some(format!("{project} needs your OK. Say allow or deny.")),
        AlertKind::NeedsYou if alert.title.contains("your OK") => Some(format!("{project} needs your OK.")),
        AlertKind::NeedsYou => Some(format!("{project} needs you.")),
        AlertKind::Notice => None,
    }
}

pub fn reply_excerpt(text: &str) -> String {
    let trimmed = text.trim();
    let symbols = trimmed.chars().filter(|c| matches!(c, '{' | '}' | ';' | '<' | '>' | '=' | '(' | ')' | '[' | ']')).count();
    if trimmed.starts_with("```") || trimmed.chars().count() > 0 && symbols as f32 / trimmed.chars().count() as f32 > CODE_RATIO {
        return "The reply is mostly code. Open it to read it.".into();
    }
    let prose: String = trimmed.lines().filter(|l| !l.trim_start().starts_with("```")).collect::<Vec<_>>().join(" ");
    let spoken = sanitize(&prose);
    if spoken.chars().count() > MAX_REPLY_CHARS { sanitize(&spoken.chars().take(MAX_REPLY_CHARS).collect::<String>()) } else { spoken }
}

const RESULT_SENTENCES: usize = 2;
const RESULT_CHARS: usize = 220;

/// What is said when a task Jharoka started finishes: its project, then the first sentences of
/// the agent's own closing message. Code is never read; a mostly-code reply is only announced.
pub fn result_line(project: &str, reply: &str, files: usize) -> String {
    let prose = reply_excerpt(reply);
    let mut summary = String::new();
    let mut sentences = 0;
    let mut rest = prose.as_str();
    while sentences < RESULT_SENTENCES && !rest.is_empty() {
        let end = rest.char_indices().find(|&(i, c)| matches!(c, '.' | '!' | '?') && rest[i + c.len_utf8()..].chars().next().is_none_or(char::is_whitespace)).map_or(rest.len(), |(i, c)| i + c.len_utf8());
        let sentence = rest[..end].trim();
        if !summary.is_empty() && summary.chars().count() + sentence.chars().count() > RESULT_CHARS {
            break;
        }
        if !sentence.is_empty() {
            if !summary.is_empty() {
                summary.push(' ');
            }
            summary.push_str(sentence);
            sentences += 1;
        }
        rest = rest[end..].trim_start();
    }
    let summary: String = summary.chars().take(RESULT_CHARS).collect();
    let changed = match files {
        0 => String::new(),
        1 => " One file changed.".into(),
        n => format!(" {n} files changed."),
    };
    if summary.is_empty() { format!("Finished in {project}.{changed}") } else { format!("In {project}: {summary}{changed}") }
}

impl Tts {
    /// Waits until nothing is being made or played, so the microphone never hears Jharoka itself.
    pub fn wait_quiet(&self, limit: std::time::Duration) -> bool {
        let started = std::time::Instant::now();
        loop {
            let busy = self.synthesizing.load(Ordering::SeqCst) || self.speaking.lock().is_ok_and(|s| s.is_some());
            if !busy {
                return true;
            }
            if started.elapsed() >= limit {
                return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }

    /// "Needs your OK" lines are said once a minute at most, however many requests come in.
    pub fn may_ask_aloud(&self) -> bool {
        let Ok(mut last) = self.asked.lock() else { return false };
        if last.is_some_and(|at| at.elapsed() < ASK_GAP) {
            return false;
        }
        *last = Some(std::time::Instant::now());
        true
    }

    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Some(pid) = self.speaking.lock().ok().and_then(|mut p| p.take()) {
            let _ = actions::kill_tree(pid);
        }
    }

    pub fn speak_checked(&self, text: &str, settings: &SpeakSettings, piper: &Piper) -> Result<(), String> {
        let spoken = sanitize(text);
        if spoken.is_empty() {
            return Ok(());
        }
        self.stop();
        if settings.engine != "piper" {
            return actions::spawn_speech(&spoken, &settings.voice, settings.rate, settings.volume).map(|child| self.track(child, None));
        }
        if !piper.ready(&settings.piper_voice) {
            return Err("That natural voice isn't downloaded yet. Download it first.".into());
        }
        let wav = piper.synthesize(&settings.piper_voice, &spoken, settings.rate)?;
        scale_wav(&wav, settings.volume);
        let child = actions::play_wav(&wav).inspect_err(|_| {
            let _ = std::fs::remove_file(&wav);
        })?;
        self.track(child, Some(wav));
        Ok(())
    }

    pub fn speak(&self, text: &str, settings: &SpeakSettings, piper: &Piper) {
        let spoken = sanitize(text);
        if spoken.is_empty() {
            return;
        }
        self.stop();
        let generation = self.generation.load(Ordering::SeqCst);
        if settings.engine == "piper" && piper.ready(&settings.piper_voice) {
            let (tts, piper, settings) = (self.clone(), piper.clone(), settings.clone());
            self.synthesizing.store(true, Ordering::SeqCst);
            std::thread::spawn(move || {
                let current = |tts: &Tts| tts.generation.load(Ordering::SeqCst) == generation;
                match piper.synthesize(&settings.piper_voice, &spoken, settings.rate) {
                    Ok(wav) if current(&tts) => {
                        scale_wav(&wav, settings.volume);
                        tts.play(wav)
                    }
                    Ok(wav) => {
                        let _ = std::fs::remove_file(wav);
                    }
                    Err(_) if current(&tts) => tts.say_with_windows(&spoken, &settings),
                    Err(_) => {}
                }
                tts.synthesizing.store(false, Ordering::SeqCst);
            });
            return;
        }
        self.say_with_windows(&spoken, settings);
    }

    fn say_with_windows(&self, spoken: &str, settings: &SpeakSettings) {
        if let Ok(child) = actions::spawn_speech(spoken, &settings.voice, settings.rate, settings.volume) {
            self.track(child, None);
        }
    }

    fn play(&self, wav: PathBuf) {
        match actions::play_wav(&wav) {
            Ok(child) => self.track(child, Some(wav)),
            Err(_) => {
                let _ = std::fs::remove_file(wav);
            }
        }
    }

    fn track(&self, mut child: Child, cleanup: Option<PathBuf>) {
        let pid = child.id();
        if let Ok(mut current) = self.speaking.lock() {
            *current = Some(pid);
        }
        let speaking = self.speaking.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
            if let Some(file) = cleanup {
                let _ = std::fs::remove_file(file);
            }
            if let Ok(mut current) = speaking.lock()
                && *current == Some(pid)
            {
                *current = None;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_finished_task_is_said_in_two_plain_sentences_and_never_as_code() {
        let reply = "Fixed the login bug by checking the token first. Tests pass. I also renamed two helpers and updated the docs.";
        assert_eq!(result_line("web", reply, 3), "In web: Fixed the login bug by checking the token first. Tests pass. 3 files changed.");
        assert_eq!(result_line("web", "Done.", 1), "In web: Done. One file changed.");
        assert_eq!(result_line("web", "", 0), "Finished in web.");
        assert!(result_line("web", "```rust\nfn main() {}\n```", 0).contains("mostly code"));
        assert!(result_line("web", &"A very long sentence goes on and on. ".repeat(40), 0).chars().count() < 260);
    }

    #[test]
    fn markdown_and_links_are_not_read_out() {
        assert_eq!(sanitize("**Done.** See `src/main.rs` and https://example.com/a?b=c now"), "Done. See src/main.rs and a link now");
        assert_eq!(sanitize("  # Heading\n\n- item  "), "Heading - item");
        assert_eq!(sanitize("bell\u{7} char"), "bell char");
        assert_eq!(sanitize(""), "");
    }

    #[test]
    fn long_text_is_cut_at_a_sentence() {
        let text = format!("First sentence here. {}", "word ".repeat(100));
        let spoken = sanitize(&text);
        assert!(spoken.chars().count() <= MAX_SPOKEN_CHARS + 1);
        let sentences = format!("{} End of the thought. {}", "word ".repeat(30), "more ".repeat(100));
        assert!(sanitize(&sentences).ends_with("End of the thought."));
    }

    #[test]
    fn alerts_become_one_short_line() {
        let alert = |kind, title: &str, project: &str| Alert { kind, project: project.into(), title: title.into(), body: "long body text".into(), session: String::new(), took_secs: None };
        assert_eq!(alert_line(&alert(AlertKind::Done, "x", "api")).unwrap(), "api finished.");
        assert_eq!(alert_line(&alert(AlertKind::NeedsYou, "api: your OK is needed", "api")).unwrap(), "api needs your OK.");
        assert_eq!(alert_line(&alert(AlertKind::NeedsYou, "Claude needs you", "")).unwrap(), "A session needs you.");
        assert_eq!(alert_line(&alert(AlertKind::Notice, "Budget", "api")), None);
    }

    #[test]
    fn code_is_never_read_aloud() {
        assert_eq!(reply_excerpt("```rust\nfn main() {}\n```"), "The reply is mostly code. Open it to read it.");
        assert_eq!(reply_excerpt("if (a[0] == b) { c(); d(); } e[1] = f;"), "The reply is mostly code. Open it to read it.");
    }

    #[test]
    fn a_normal_reply_is_read_in_short() {
        assert_eq!(reply_excerpt("I added the toggle. All tests pass."), "I added the toggle. All tests pass.");
        assert!(reply_excerpt(&"A sentence. ".repeat(100)).chars().count() <= MAX_REPLY_CHARS);
        assert_eq!(reply_excerpt("Fixed it.\n```\ncode\n```\nTests pass."), "Fixed it. code Tests pass.");
    }
}
