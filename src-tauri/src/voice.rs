use crate::audio::{self, Recorder};
use crate::intent::{self, Intent};
use crate::speech::Speech;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Idle,
    Listening,
    Working,
    Ready,
    Failed,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct View {
    pub phase: Phase,
    pub transcript: String,
    pub intent: Option<Intent>,
    pub error: String,
    pub fix: String,
    pub toggle: bool,
    pub level: f32,
    pub took_ms: Option<u64>,
    pub seq: u64,
}

struct Inner {
    recorder: Option<Recorder>,
    since: Option<Instant>,
    view: View,
}

#[derive(Clone)]
pub struct Voice(Arc<Mutex<Inner>>);

pub fn fix_for(error: &str) -> &'static str {
    let lower = error.to_lowercase();
    if lower.contains("microphone") {
        "Check that a microphone is connected and that Windows lets desktop apps use it: Settings, Privacy & security, Microphone."
    } else if lower.contains("isn't set up") {
        "Open Settings, General, Voice input and download a speech model."
    } else if lower.contains("didn't catch") {
        "Speak a little closer to the microphone and keep the key held for the whole sentence."
    } else if lower.contains("still working") {
        "Wait a moment for the last recording to finish."
    } else {
        "Delete the downloaded speech files in Settings and download them again. If it keeps failing, report it with this message."
    }
}

pub fn idle() -> View {
    blank(0)
}

fn blank(seq: u64) -> View {
    View { phase: Phase::Idle, transcript: String::new(), intent: None, error: String::new(), fix: String::new(), toggle: false, level: 0.0, took_ms: None, seq }
}

fn failed(seq: u64, error: String, took_ms: Option<u64>) -> View {
    View { phase: Phase::Failed, fix: fix_for(&error).into(), error, took_ms, ..blank(seq) }
}

fn settled(seq: u64, outcome: Result<String, String>, projects: &[String], took_ms: u64) -> View {
    match outcome {
        Err(error) => failed(seq, error, Some(took_ms)),
        Ok(raw) => {
            let transcript = intent::clean_transcript(&raw);
            if transcript.is_empty() {
                return failed(seq, "I didn't catch anything. Hold the key, speak, then let go.".into(), Some(took_ms));
            }
            let intent = intent::parse(&transcript, projects);
            View { phase: Phase::Ready, transcript, intent: Some(intent), took_ms: Some(took_ms), ..blank(seq) }
        }
    }
}

impl Default for Voice {
    fn default() -> Self {
        Voice(Arc::new(Mutex::new(Inner { recorder: None, since: None, view: blank(0) })))
    }
}

impl Voice {
    pub fn view(&self) -> View {
        let inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
        View { level: inner.recorder.as_ref().map_or(0.0, Recorder::level), ..inner.view.clone() }
    }

    pub fn listening_for(&self) -> Option<Duration> {
        self.0.lock().ok().and_then(|i| i.since.map(|s| s.elapsed()))
    }

    pub fn begin(&self, toggle: bool) -> Result<(), String> {
        let mut inner = self.0.lock().map_err(|e| e.to_string())?;
        match inner.view.phase {
            Phase::Listening => return Ok(()),
            Phase::Working => return Err("Still working on the last recording.".into()),
            _ => {}
        }
        let seq = inner.view.seq + 1;
        match Recorder::start() {
            Ok(recorder) => {
                inner.recorder = Some(recorder);
                inner.since = Some(Instant::now());
                inner.view = View { phase: Phase::Listening, toggle, ..blank(seq) };
                Ok(())
            }
            Err(error) => {
                inner.view = failed(seq, error.clone(), None);
                Err(error)
            }
        }
    }

    pub fn end(&self, speech: Speech, model: String, projects: Vec<String>) {
        let (recorder, seq) = {
            let Ok(mut inner) = self.0.lock() else { return };
            let Some(recorder) = inner.recorder.take() else { return };
            inner.since = None;
            inner.view.phase = Phase::Working;
            (recorder, inner.view.seq)
        };
        let shared = self.clone();
        let started = Instant::now();
        std::thread::spawn(move || {
            let outcome = recorder.finish().and_then(|samples| {
                if audio::has_speech(&samples) {
                    speech.transcribe(&model, &samples, &projects)
                } else {
                    Ok(String::new())
                }
            });
            if let Ok(mut inner) = shared.0.lock() {
                inner.view = settled(seq, outcome, &projects, started.elapsed().as_millis() as u64);
            }
        });
    }

    pub fn cancel(&self) {
        if let Ok(mut inner) = self.0.lock() {
            inner.recorder = None;
            inner.since = None;
            inner.view = blank(inner.view.seq);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names() -> Vec<String> {
        vec!["Jharoka".to_string()]
    }

    #[test]
    fn a_transcript_becomes_a_ready_view_with_its_intent() {
        let view = settled(3, Ok("Open Jharoka.".into()), &names(), 1500);
        assert_eq!((view.phase, view.seq), (Phase::Ready, 3));
        assert_eq!(view.transcript, "Open Jharoka.");
        assert_eq!(view.intent, Some(Intent::Open { project: "Jharoka".into() }));
        assert_eq!(view.took_ms, Some(1500));
    }

    #[test]
    fn nothing_heard_is_a_failure_with_advice() {
        for raw in ["", "   ", "[BLANK_AUDIO]"] {
            let view = settled(1, Ok(raw.into()), &names(), 10);
            assert_eq!(view.phase, Phase::Failed);
            assert!(view.error.contains("didn't catch"));
            assert!(view.intent.is_none());
        }
    }

    #[test]
    fn an_engine_error_is_reported_as_is() {
        let view = settled(1, Err("The speech engine failed.".into()), &names(), 10);
        assert_eq!((view.phase, view.error.as_str()), (Phase::Failed, "The speech engine failed."));
    }

    #[test]
    fn every_failure_comes_with_advice() {
        for error in ["No microphone was found.", "Couldn't open the microphone: busy", "Voice input isn't set up yet.", "I didn't catch anything.", "Still working on the last recording.", "The speech engine failed."] {
            let view = failed(1, error.into(), None);
            assert!(view.fix.len() > 20, "{error}");
        }
        assert!(fix_for("No microphone was found.").contains("Privacy"));
        assert!(fix_for("Voice input isn't set up yet.").contains("download"));
    }

    #[test]
    fn ending_without_recording_changes_nothing() {
        let voice = Voice::default();
        let dir = std::env::temp_dir().join(format!("jharoka-voice-{}", std::process::id()));
        voice.end(Speech::new(dir), "fast".into(), vec![]);
        assert_eq!(voice.view().phase, Phase::Idle);
    }

    #[test]
    fn cancelling_returns_to_idle_and_keeps_the_sequence() {
        let voice = Voice::default();
        voice.0.lock().unwrap().since = Some(Instant::now());
        voice.0.lock().unwrap().view = View { phase: Phase::Ready, transcript: "x".into(), seq: 7, ..blank(7) };
        voice.cancel();
        let view = voice.view();
        assert_eq!((view.phase, view.seq, view.transcript.as_str()), (Phase::Idle, 7, ""));
        assert!(voice.listening_for().is_none());
    }
}
