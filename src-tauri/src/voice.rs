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
    Done,
    Failed,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct View {
    pub phase: Phase,
    pub transcript: String,
    pub intent: Option<Intent>,
    pub confirm: bool,
    pub choices: Vec<String>,
    pub outcome: String,
    pub busy: String,
    pub error: String,
    pub fix: String,
    pub toggle: bool,
    pub level: f32,
    pub took_ms: Option<u64>,
    pub seq: u64,
    /// The open window shows its own microphone indicator, so the overlay stays out of the way.
    pub quiet: bool,
    /// These words belong in the message box that is open, not in a new task.
    pub dictate: bool,
    /// The cockpit composer that owned the microphone when recording started.
    pub dictation_target: Option<String>,
    /// A project to pre-select when the words name none.
    pub suggest: String,
    /// What the speech engine makes of the words so far, while the key is still down.
    pub partial: String,
    /// The task is held for a few seconds before it is sent; Cancel or "wait" stops it.
    pub hold: bool,
    /// Which chat this goes to and why, when Jharoka chose one on its own.
    pub note: String,
    /// The chats to choose from when Jharoka could not decide; the first is recommended.
    pub picks: Vec<PickOption>,
    /// While the microphone is open for an answer: the question Jharoka just asked.
    pub question: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PickOption {
    pub id: String,
    pub label: String,
    pub detail: String,
}

pub enum PickPlan {
    Auto { id: String, label: String, why: String },
    New { why: String },
    Ask { options: Vec<PickOption> },
}

#[derive(Debug, PartialEq)]
pub enum Step {
    Show,
    Execute(Intent),
    Dismiss,
}

const MAX_FOLLOW_UPS: u8 = 2;
const SILENCE_STEP: Duration = Duration::from_millis(60);
const HOLD: Duration = Duration::from_secs(4);
const PREVIEW_EVERY: Duration = Duration::from_millis(300);
const PREVIEW_MIN_SAMPLES: usize = 12_000;
/// While the last moments are silent there is nothing new to hear, and the engine only invents words.
const PREVIEW_TAIL_SAMPLES: usize = 12_000;
/// The live words are heard in chunks of about 20 seconds, so a long dictation neither slows down nor loses its start.
const PREVIEW_CHUNK_SAMPLES: usize = 16_000 * 20;

pub type Refine = Arc<dyn Fn(&str, &[String]) -> Option<Intent> + Send + Sync>;
pub type Execute = Arc<dyn Fn(Intent) + Send + Sync>;
pub type Announce = Arc<dyn Fn(&View) + Send + Sync>;
/// Tries to use the words as the answer to a question an agent is waiting on.
/// Turns what has been heard so far into text, for the live preview.
pub type Live = Arc<dyn Fn(&[i16]) -> Option<String> + Send + Sync>;
/// Ends the recording, as pressing the talk key again would.
pub type Stop = Arc<dyn Fn() + Send + Sync>;
/// Decides whether a task for a project continues a chat, starts a new one, or needs asking.
pub type Pick = Arc<dyn Fn(&str, &str) -> Option<PickPlan> + Send + Sync>;
pub type Answer = Arc<dyn Fn(&str) -> Option<Result<String, String>> + Send + Sync>;

#[derive(Clone)]
pub struct Callbacks {
    pub refine: Refine,
    pub execute: Execute,
    pub announce: Announce,
    pub answer: Answer,
    pub pick: Pick,
}

struct Inner {
    chosen: Option<(String, String)>,
    follow_ups: u8,
    saved: Option<View>,
    recorder: Option<Recorder>,
    since: Option<Instant>,
    pending: Option<Intent>,
    view: View,
    context: Context,
    /// A screenshot waits to be sent, so the task is never started without a confirm.
    screen: bool,
    cancelled: u64,
    heard: (String, usize),
}

#[derive(Clone, Default)]
struct Context {
    project: Option<String>,
    local: bool,
    dictate: bool,
    dictation_target: Option<String>,
    auto: bool,
    hold: Duration,
    recent: Option<String>,
    /// The open voice card is a running conversation: words naming no project continue the last one.
    sticky: bool,
    /// The words are for the message box on the voice card, not a command.
    compose: bool,
    /// A conversation with this project's chat is open: every sentence goes to it word for word.
    chat: Option<String>,
    /// The words were typed, not heard.
    typed: bool,
    /// Jharoka's own window had the keyboard when the key went down.
    focused: bool,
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
    } else if lower.contains("start menu") {
        "Say the program's name as Windows lists it, for example “Firefox Developer Edition”."
    } else if lower.contains("no permission request") {
        "It may already have been answered with a click."
    } else if lower.contains("nothing is waiting") {
        "Say a command first, for example: ask Claude in a project to do something."
    } else if lower.contains("still working") {
        "Wait a moment for the last recording to finish."
    } else if lower.contains("speech engine") || lower.contains("model") || lower.contains("whisper") {
        "Delete the downloaded speech files in Settings and download them again. If it keeps failing, report it with this message."
    } else if lower.contains("project") || lower.contains("folder") || lower.contains("task") {
        "Check the project name, or add the folder in Workspace."
    } else {
        "Try once more. If it keeps failing, report it with this message."
    }
}

pub fn idle() -> View {
    blank(0)
}

fn blank(seq: u64) -> View {
    View {
        phase: Phase::Idle,
        transcript: String::new(),
        intent: None,
        confirm: false,
        choices: Vec::new(),
        outcome: String::new(),
        busy: String::new(),
        error: String::new(),
        fix: String::new(),
        toggle: false,
        level: 0.0,
        took_ms: None,
        seq,
        quiet: false,
        dictate: false,
        dictation_target: None,
        suggest: String::new(),
        partial: String::new(),
        hold: false,
        note: String::new(),
        picks: Vec::new(),
        question: String::new(),
    }
}

const DANGLING: [&str; 16] = ["the", "a", "an", "in", "on", "to", "of", "and", "so", "then", "for", "with", "that", "my", "this", "is"];

fn is_fragment(text: &str) -> bool {
    let words: Vec<String> = text.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();
    words.len() < 2 || words.last().is_some_and(|w| DANGLING.contains(&w.as_str()))
}

fn failed(seq: u64, error: String, took_ms: Option<u64>) -> View {
    View { phase: Phase::Failed, fix: fix_for(&error).into(), error, took_ms, ..blank(seq) }
}

pub fn needs_confirmation(intent: &Intent) -> bool {
    match intent {
        Intent::Run { .. } | Intent::Clone { .. } | Intent::Stop { .. } | Intent::Compare { .. } | Intent::OpenApp { .. } => true,
        Intent::Unknown { text } => !text.is_empty(),
        Intent::Open { .. } | Intent::Status | Intent::Recall { .. } | Intent::Launch { .. } | Intent::Explore { .. } | Intent::Say { .. } | Intent::Confirm | Intent::Cancel => false,
    }
}

pub fn spoken(view: &View) -> Option<String> {
    match (view.phase, view.intent.as_ref()) {
        (Phase::Failed, _) => Some(view.error.clone()),
        (Phase::Done, _) => Some(view.outcome.clone()),
        (Phase::Ready, Some(Intent::Run { project, .. })) if view.hold => Some(format!("Sending this to {project}. Say cancel to stop.")),
        (Phase::Ready, Some(Intent::Run { project, .. })) => Some(format!("Send this to {project}? Say yes to confirm.")),
        (Phase::Ready, Some(Intent::OpenApp { name })) => Some(format!("Open {name}? Say yes to confirm.")),
        (Phase::Ready, Some(Intent::Clone { repo })) => Some(format!("Clone {repo}? Say yes to confirm.")),
        (Phase::Ready, Some(Intent::Stop { project })) => Some(format!("Stop the task in {project}? Say yes to confirm.")),
        (Phase::Ready, Some(Intent::Compare { project, .. })) => Some(format!("Compare agents in {project}? Say yes to confirm.")),
        (Phase::Ready, Some(Intent::Unknown { .. })) if !view.suggest.is_empty() => Some(format!("Send this to {}? Say yes to confirm.", view.suggest)),
        (Phase::Ready, Some(Intent::Unknown { .. })) => Some("I didn't recognise a command. Pick a project on screen to use those words as a task.".into()),
        _ => None,
    }
}

pub fn plan(intent: &Intent, pending: Option<&Intent>) -> Step {
    match intent {
        Intent::Confirm => pending.map_or(Step::Show, |p| Step::Execute(p.clone())),
        Intent::Cancel => if pending.is_some() { Step::Dismiss } else { Step::Show },
        Intent::Open { .. } | Intent::Status | Intent::Recall { .. } | Intent::Launch { .. } | Intent::Explore { .. } | Intent::Say { .. } => Step::Execute(intent.clone()),
        _ => Step::Show,
    }
}

pub fn resolve_choice(pending: Intent, project: Option<&str>, names: &[String]) -> Result<Intent, String> {
    match (pending, project) {
        (Intent::Unknown { text }, Some(project)) => {
            let known = names.iter().any(|n| n == project);
            if known && !text.is_empty() { Ok(Intent::Run { project: project.to_string(), prompt: text }) } else { Err("Choose one of your projects.".into()) }
        }
        (Intent::Unknown { .. }, None) => Err("Choose a project for this task.".into()),
        (other, _) => Ok(other),
    }
}

/// "The recommended one", "the second", "new chat" or a word from a title, as the id of the choice.
fn pick_by_words(picks: &[PickOption], heard: &str) -> Option<String> {
    let said: Vec<String> = heard.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(String::from).collect();
    let has = |list: &[&str]| said.iter().any(|w| list.contains(&w.as_str()));
    if has(&["new", "fresh"]) {
        return Some("new".into());
    }
    if has(&["recommended", "recommend", "recommendation", "yes", "yeah", "yep", "ok", "okay", "sure", "go", "ahead"]) {
        return picks.first().map(|p| p.id.clone());
    }
    let by_word: Vec<&PickOption> = picks.iter().filter(|p| p.label.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|w| w.len() > 3 && said.iter().any(|s| s == w))).collect();
    if let [only] = by_word[..] {
        return Some(only.id.clone());
    }
    let labels: Vec<String> = picks.iter().map(|p| p.label.clone()).collect();
    crate::assistant::pick_option(&labels, heard).map(|i| picks[i].id.clone())
}

/// A sentence in an open chat is a message to that chat, never a command for Jharoka to interpret.
fn settled_chat(seq: u64, outcome: Result<String, String>, took_ms: u64, project: &str) -> (View, Step) {
    let raw = match outcome {
        Err(error) => return (failed(seq, error, Some(took_ms)), Step::Show),
        Ok(raw) => raw,
    };
    let transcript = intent::clean_transcript(&raw);
    if transcript.is_empty() {
        return (failed(seq, "I didn't catch anything. Hold the key, speak, then let go.".into(), Some(took_ms)), Step::Show);
    }
    let heard = Intent::Run { project: project.to_string(), prompt: transcript.clone() };
    let step = plan(&heard, None);
    (View { phase: Phase::Ready, transcript, intent: Some(heard), confirm: true, took_ms: Some(took_ms), ..blank(seq) }, step)
}

fn settled(seq: u64, outcome: Result<String, String>, projects: &[String], took_ms: u64, refine: &Refine, pending: Option<&Intent>) -> (View, Step) {
    let raw = match outcome {
        Err(error) => return (failed(seq, error, Some(took_ms)), Step::Show),
        Ok(raw) => raw,
    };
    let transcript = intent::clean_transcript(&raw);
    if transcript.is_empty() {
        return (failed(seq, "I didn't catch anything. Hold the key, speak, then let go.".into(), Some(took_ms)), Step::Show);
    }
    let mut heard = intent::parse(&transcript, projects);
    let answer_words = matches!(heard, Intent::Confirm | Intent::Cancel);
    if (matches!(heard, Intent::Unknown { .. }) || (!answer_words && pending.is_none()))
        && let Some(better) = refine(&transcript, projects)
    {
        heard = better;
    }
    let step = plan(&heard, pending);
    if matches!(heard, Intent::Confirm | Intent::Cancel) && step == Step::Show {
        return (failed(seq, "Nothing is waiting for a yes or a no.".into(), Some(took_ms)), Step::Show);
    }
    let choices = if matches!(heard, Intent::Unknown { .. }) { projects.to_vec() } else { Vec::new() };
    let confirm = needs_confirmation(&heard);
    (View { phase: Phase::Ready, transcript, intent: Some(heard), confirm, choices, took_ms: Some(took_ms), ..blank(seq) }, step)
}

impl Default for Voice {
    fn default() -> Self {
        Voice(Arc::new(Mutex::new(Inner { chosen: None, follow_ups: 0, saved: None, recorder: None, since: None, pending: None, view: blank(0), context: Context { hold: HOLD, ..Context::default() }, screen: false, cancelled: 0, heard: Default::default() })))
    }
}

impl Voice {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn view(&self) -> View {
        let inner = self.lock();
        View { level: inner.recorder.as_ref().map_or(0.0, Recorder::level), ..inner.view.clone() }
    }

    fn stop_on_silence(&self, seq: u64, stop: Stop) {
        let shared = self.clone();
        std::thread::spawn(move || {
            let mut endpoint = audio::Endpointer::default();
            loop {
                std::thread::sleep(SILENCE_STEP);
                let level = {
                    let inner = shared.lock();
                    match (&inner.recorder, inner.view.phase) {
                        (Some(recorder), Phase::Listening) if inner.view.seq == seq => recorder.level(),
                        _ => return,
                    }
                };
                if endpoint.feed(level, SILENCE_STEP) {
                    stop();
                    return;
                }
            }
        });
    }

    fn preview(&self, seq: u64, live: Live) {
        let shared = self.clone();
        std::thread::spawn(move || {
            // Words already settled in chunks, where the next chunk starts, and the words of the open chunk.
            let (mut settled, mut from, mut open) = (String::new(), 0usize, String::new());
            let join = |a: &str, b: &str| format!("{a} {b}").trim().to_string();
            loop {
                std::thread::sleep(PREVIEW_EVERY);
                let samples = {
                    let inner = shared.lock();
                    match (&inner.recorder, inner.view.phase) {
                        (Some(recorder), Phase::Listening) if inner.view.seq == seq => recorder.snapshot(),
                        _ => return,
                    }
                };
                let window = &samples[from.min(samples.len())..];
                if window.len() > PREVIEW_CHUNK_SAMPLES {
                    let cut = audio::quiet_cut(&window[..PREVIEW_CHUNK_SAMPLES]);
                    let chunk = &window[..cut];
                    let Some(text) = (if audio::has_speech(chunk) { live(chunk) } else { Some(String::new()) }) else { continue };
                    let mut inner = shared.lock();
                    if inner.view.seq != seq || inner.view.phase != Phase::Listening {
                        return;
                    }
                    settled = join(&settled, &text);
                    open.clear();
                    from += cut;
                    inner.heard = (settled.clone(), from);
                    inner.view.partial = settled.clone();
                    continue;
                }
                if window.len() < PREVIEW_MIN_SAMPLES || !audio::sounds_like_voice(window, PREVIEW_TAIL_SAMPLES) {
                    continue;
                }
                let text = live(window);
                let mut inner = shared.lock();
                if inner.view.seq != seq || inner.view.phase != Phase::Listening {
                    return;
                }
                let Some(text) = text.filter(|t| !t.is_empty() && (open.chars().count() < 20 || t.chars().count() * 2 >= open.chars().count())) else { continue };
                open = text;
                inner.view.partial = join(&settled, &open);
            }
        });
    }

    pub fn listening_for(&self) -> Option<Duration> {
        self.lock().since.map(|s| s.elapsed())
    }

    #[cfg(test)]
    pub fn pending(&self) -> Option<Intent> {
        self.lock().pending.clone()
    }

    pub fn begin(&self, toggle: bool, focused: bool, live: Option<Live>, stop: Option<Stop>) -> Result<(), String> {
        let mut inner = self.lock();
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
                inner.heard = Default::default();
                inner.context.focused = focused;
                let quiet = inner.context.local && focused;
                let question = inner.saved.as_ref().filter(|v| v.phase == Phase::Done && v.outcome.trim_end().ends_with('?')).map(|v| v.outcome.clone()).unwrap_or_default();
                let dictation_target = if focused && inner.context.dictate { inner.context.dictation_target.clone() } else { None };
                inner.view = View { phase: Phase::Listening, toggle, quiet, question, dictation_target, ..blank(seq) };
                drop(inner);
                if let Some(live) = live {
                    self.preview(seq, live);
                }
                if let Some(stop) = stop {
                    self.stop_on_silence(seq, stop);
                }
                Ok(())
            }
            Err(error) => {
                inner.view = failed(seq, error.clone(), None);
                Err(error)
            }
        }
    }

    pub fn end(&self, speech: Speech, model: String, projects: Vec<String>, callbacks: Callbacks) {
        let (recorder, seq, pending, context, heard) = {
            let mut inner = self.lock();
            let Some(recorder) = inner.recorder.take() else { return };
            inner.since = None;
            inner.view.phase = Phase::Working;
            let mut context = inner.context.clone();
            context.dictation_target = inner.view.dictation_target.clone();
            (recorder, inner.view.seq, inner.pending.clone(), context, std::mem::take(&mut inner.heard))
        };
        let shared = self.clone();
        let started = Instant::now();
        std::thread::spawn(move || {
            let outcome = recorder.finish().and_then(|samples| {
                let (settled, from) = if speech.live_uses(&model) { heard } else { Default::default() };
                let rest = &samples[from.min(samples.len())..];
                let text = if audio::has_speech(rest) { speech.transcribe(&model, rest, &projects)? } else { String::new() };
                Ok(format!("{settled} {text}").trim().to_string())
            });
            shared.complete(seq, outcome, &projects, started, &callbacks, pending.as_ref(), &context);
        });
    }

    fn complete(&self, seq: u64, outcome: Result<String, String>, projects: &[String], started: Instant, callbacks: &Callbacks, pending: Option<&Intent>, context: &Context) {
        if self.lock().cancelled == seq {
            return;
        }
        if let Some(target) = &context.dictation_target {
            let took = started.elapsed().as_millis() as u64;
            let view = match outcome {
                Err(error) => failed(seq, error, Some(took)),
                Ok(raw) => {
                    let transcript = intent::clean_transcript(&raw);
                    if transcript.is_empty() {
                        failed(seq, "I didn't catch anything. Hold the key, speak, then let go.".into(), Some(took))
                    } else {
                        View { phase: Phase::Ready, transcript, dictate: true, dictation_target: Some(target.clone()), took_ms: Some(took), ..blank(seq) }
                    }
                }
            };
            self.lock().view = View { dictation_target: Some(target.clone()), ..view };
            return;
        }
        if pending.is_none()
            && let Ok(raw) = &outcome
        {
            let heard = intent::clean_transcript(raw);
            let answered = if matches!(intent::parse(&heard, projects), Intent::Unknown { .. } | Intent::Confirm | Intent::Cancel) {
                (callbacks.answer)(&heard).or_else(|| crate::assistant::permission_words(&heard).map(|_| Err("No permission request is waiting, so there is nothing to allow or deny.".to_string())))
            } else {
                None
            };
            if let Some(result) = answered {
                let view = {
                    let mut inner = self.lock();
                    let seq = inner.view.seq;
                    inner.view = match result {
                        Ok(outcome) => View { phase: Phase::Done, outcome, transcript: heard, ..blank(seq) },
                        Err(error) => View { transcript: heard, ..failed(seq, error, None) },
                    };
                    inner.view.clone()
                };
                (callbacks.announce)(&view);
                return;
            }
        }
        if let Ok(raw) = &outcome
            && intent::clean_transcript(raw).is_empty()
        {
            let mut inner = self.lock();
            if let Some(saved) = inner.saved.take() {
                inner.view = View { seq, ..saved };
                return;
            }
        }
        if let (Some(Intent::Run { .. }), Ok(raw)) = (pending, &outcome) {
            let picks = self.lock().view.picks.clone();
            if !picks.is_empty()
                && let Some(id) = pick_by_words(&picks, &intent::clean_transcript(raw))
                && let Ok(intent) = self.choose(&id)
            {
                (callbacks.execute)(intent);
                return;
            }
        }
        let earlier_suggestion = self.lock().view.suggest.clone();
        let refine: Refine = if (context.dictate && context.focused) || context.compose { Arc::new(|_, _| None) } else { callbacks.refine.clone() };
        let chat = context.chat.as_ref().filter(|p| projects.contains(p) && pending.is_none() && !context.compose && !(context.dictate && context.focused));
        let took = started.elapsed().as_millis() as u64;
        let (mut view, mut step) = match chat {
            Some(project) => settled_chat(seq, outcome, took, project),
            None => settled(seq, outcome, projects, took, &refine, pending),
        };
        let straight = chat.is_some() && context.typed;
        if matches!(view.intent, Some(Intent::Unknown { .. })) && view.phase == Phase::Ready {
            let text = match &view.intent {
                Some(Intent::Unknown { text }) => text.clone(),
                _ => String::new(),
            };
            if (context.dictate && context.focused) || context.compose {
                view = View { dictate: true, confirm: false, choices: Vec::new(), ..view };
            } else if let (crate::names::Match::Maybe(close), _) = crate::names::find_in_sentence(&text, projects) {
                let mut ordered: Vec<String> = close.iter().map(|i| projects[*i].clone()).collect();
                let rest: Vec<String> = projects.iter().filter(|p| !ordered.contains(p)).cloned().collect();
                ordered.extend(rest);
                view.suggest = ordered[0].clone();
                view.choices = ordered;
            } else if let Some(project) = context.recent.as_ref().filter(|p| projects.contains(p) && (context.sticky || crate::context::refers_back(&text))) {
                view.suggest = project.clone();
            } else if let Some(project) = context.project.as_ref().filter(|p| projects.contains(p)) {
                view.suggest = project.clone();
            }
        }
        if let Step::Execute(Intent::Unknown { text }) = &step {
            step = if earlier_suggestion.is_empty() { Step::Show } else { Step::Execute(Intent::Run { project: earlier_suggestion.clone(), prompt: text.clone() }) };
        }
        if step == Step::Show && earlier_suggestion.is_empty() && !view.dictate && view.phase == Phase::Ready
            && let Some(Intent::Unknown { text }) = &view.intent
            && is_fragment(text)
        {
            view = View { transcript: text.clone(), ..failed(seq, format!("I only caught “{text}”, and didn't catch the rest."), Some(started.elapsed().as_millis() as u64)) };
        }
        let mut asking = false;
        if step == Step::Show && view.phase == Phase::Ready && view.phase == Phase::Ready && !view.dictate {
            let task = match &view.intent {
                Some(Intent::Run { project, prompt }) => Some((project.clone(), prompt.clone())),
                Some(Intent::Unknown { text }) if !view.suggest.is_empty() && !text.is_empty() => Some((view.suggest.clone(), text.clone())),
                _ => None,
            };
            if let Some((project, prompt)) = task {
                match (callbacks.pick)(&project, &prompt) {
                    Some(PickPlan::Auto { id, label, why }) => {
                        view.note = format!("Continuing “{label}” ({why}). Say “new chat” to start fresh.");
                        self.lock().chosen = Some((project, id));
                    }
                    Some(PickPlan::New { why }) => {
                        view.note = format!("Starting a new chat ({why}).");
                        self.lock().chosen = Some((project, "new".into()));
                    }
                    Some(PickPlan::Ask { options }) => {
                        view.picks = options;
                        view.confirm = true;
                        asking = true;
                    }
                    None => {}
                }
            }
        }
        if (context.auto || straight) && !self.lock().screen && !asking && step == Step::Show && view.phase == Phase::Ready && !view.dictate {
            let task = match &view.intent {
                Some(Intent::Run { project, prompt }) => Some((project.clone(), prompt.clone())),
                Some(Intent::Unknown { text }) if !view.suggest.is_empty() && !text.is_empty() => Some((view.suggest.clone(), text.clone())),
                _ => None,
            };
            if let Some((project, prompt)) = task {
                let intent = Intent::Run { project, prompt };
                view.intent = Some(intent);
                view.confirm = true;
                view.hold = true;
            }
        }
        {
            let mut inner = self.lock();
            match &step {
                Step::Dismiss => {
                    inner.pending = None;
                    inner.view = blank(seq);
                }
                Step::Execute(_) => {
                    inner.pending = None;
                    inner.view = View { phase: Phase::Working, busy: "Working on it…".into(), ..view.clone() };
                }
                Step::Show => {
                    inner.pending = view.intent.clone().filter(needs_confirmation).filter(|_| !view.dictate);
                    inner.view = view.clone();
                }
            }
        }
        match step {
            Step::Execute(intent) => (callbacks.execute)(intent),
            Step::Show if view.dictate => {}
            Step::Show => {
                (callbacks.announce)(&view);
                if view.hold {
                    self.send_after_hold(seq, if straight { Duration::from_millis(400) } else { context.hold }, callbacks.clone());
                }
            }
            Step::Dismiss => {}
        }
    }

    fn send_after_hold(&self, seq: u64, hold: Duration, callbacks: Callbacks) {
        let shared = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(hold);
            let intent = {
                let mut inner = shared.lock();
                if inner.view.seq != seq || !inner.view.hold || inner.view.phase != Phase::Ready {
                    return;
                }
                let Some(intent) = inner.pending.take() else { return };
                inner.view = View { phase: Phase::Working, busy: "Working on it…".into(), hold: false, confirm: false, ..inner.view.clone() };
                intent
            };
            (callbacks.execute)(intent);
        });
    }

    pub fn submit_text(&self, text: &str, projects: Vec<String>, callbacks: Callbacks) -> Result<(), String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("Write something first.".into());
        }
        let (seq, pending, context) = {
            let mut inner = self.lock();
            if matches!(inner.view.phase, Phase::Listening | Phase::Working) {
                return Err("Still working on the last one.".into());
            }
            let seq = inner.view.seq + 1;
            inner.view = View { phase: Phase::Working, busy: "Understanding…".into(), transcript: text.to_string(), ..blank(seq) };
            (seq, inner.pending.clone(), Context { dictate: false, dictation_target: None, typed: true, ..inner.context.clone() })
        };
        let shared = self.clone();
        let (text, started) = (text.to_string(), Instant::now());
        std::thread::spawn(move || shared.complete(seq, Ok(text), &projects, started, &callbacks, pending.as_ref(), &context));
        Ok(())
    }

    fn run_target(inner: &Inner) -> Option<(String, String)> {
        match inner.pending.as_ref()? {
            Intent::Run { project, prompt } => Some((project.clone(), prompt.clone())),
            Intent::Unknown { text } if !inner.view.suggest.is_empty() => Some((inner.view.suggest.clone(), text.clone())),
            _ => None,
        }
    }

    /// The owner chose one of the offered chats (or a new one): remember it for the send.
    pub fn choose(&self, id: &str) -> Result<Intent, String> {
        let mut inner = self.lock();
        if id != "new" && !inner.view.picks.iter().any(|p| p.id == id) {
            return Err("That chat is not one of the choices.".into());
        }
        let (project, prompt) = Self::run_target(&inner).ok_or("Nothing is waiting for a choice.")?;
        inner.chosen = Some((project.clone(), id.to_string()));
        inner.pending = None;
        inner.view = View { phase: Phase::Working, busy: "Working on it…".into(), confirm: false, picks: Vec::new(), ..inner.view.clone() };
        Ok(Intent::Run { project, prompt })
    }

    pub fn take_chosen(&self, project: &str) -> Option<String> {
        let mut inner = self.lock();
        inner.chosen.take().filter(|(p, _)| p == project).map(|(_, id)| id)
    }

    pub fn take_pending(&self, project: Option<&str>, names: &[String]) -> Result<Intent, String> {
        let mut inner = self.lock();
        let pending = inner.pending.clone().ok_or("Nothing is waiting for your answer.")?;
        let resolved = resolve_choice(pending, project, names)?;
        inner.pending = None;
        inner.view = View { phase: Phase::Working, busy: "Working on it…".into(), confirm: false, choices: Vec::new(), ..inner.view.clone() };
        Ok(resolved)
    }

    pub fn set_context(&self, project: Option<String>, local: bool) {
        let mut inner = self.lock();
        inner.context.project = project;
        inner.context.local = local;
    }

    /// Stops the countdown of a held task so its words can be edited; the confirm card stays.
    pub fn pause_hold(&self) {
        let mut inner = self.lock();
        if inner.view.phase == Phase::Ready {
            inner.view.hold = false;
        }
    }

    pub fn set_screen(&self, on: bool) {
        self.lock().screen = on;
    }

    pub fn set_auto_start(&self, on: bool) {
        self.lock().context.auto = on;
    }

    /// Allows at most two answers in a row without the talk key, and remembers the question on screen.
    pub fn start_follow_up(&self) -> bool {
        let mut inner = self.lock();
        if inner.follow_ups >= MAX_FOLLOW_UPS || inner.view.phase != Phase::Ready || !inner.view.confirm || inner.pending.is_none() {
            return false;
        }
        inner.follow_ups += 1;
        inner.saved = Some(inner.view.clone());
        true
    }

    pub fn arm_answer(&self) -> bool {
        let mut inner = self.lock();
        if inner.follow_ups >= MAX_FOLLOW_UPS || !matches!(inner.view.phase, Phase::Idle | Phase::Done) {
            return false;
        }
        inner.follow_ups += 1;
        inner.saved = Some(inner.view.clone());
        true
    }

    /// A click answered what the open microphone was waiting to hear, so the microphone closes.
    pub fn cancel_answer(&self) {
        let mut inner = self.lock();
        if inner.view.phase == Phase::Listening && inner.saved.is_some() {
            inner.recorder = None;
            inner.since = None;
            inner.saved = None;
            inner.view = blank(inner.view.seq);
        }
    }

    pub fn key_pressed(&self) {
        let mut inner = self.lock();
        inner.follow_ups = 0;
        inner.saved = None;
    }

    pub fn screen_project(&self) -> Option<String> {
        self.lock().context.project.clone()
    }

    pub fn set_recent(&self, project: Option<String>) {
        self.lock().context.recent = project;
    }

    pub fn set_chat(&self, project: Option<String>) {
        self.lock().context.chat = project;
    }

    pub fn set_compose(&self, on: bool) {
        self.lock().context.compose = on;
    }

    pub fn set_sticky(&self, on: bool) {
        self.lock().context.sticky = on;
    }

    pub fn set_dictation(&self, target: Option<String>) {
        let mut inner = self.lock();
        inner.context.dictate = target.is_some();
        inner.context.dictation_target = target;
    }

    pub fn busy(&self, text: &str) {
        self.lock().view.busy = text.to_string();
    }

    pub fn finish_ok(&self, outcome: String) {
        let mut inner = self.lock();
        let seq = inner.view.seq;
        inner.view = View { phase: Phase::Done, outcome, transcript: inner.view.transcript.clone(), ..blank(seq) };
    }

    pub fn finish_err(&self, error: String) {
        let mut inner = self.lock();
        let seq = inner.view.seq;
        inner.view = View { transcript: inner.view.transcript.clone(), ..failed(seq, error, None) };
    }

    pub fn cancel(&self) {
        let mut inner = self.lock();
        inner.recorder = None;
        inner.since = None;
        inner.pending = None;
        inner.cancelled = inner.view.seq;
        inner.view = blank(inner.view.seq);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names() -> Vec<String> {
        vec!["Jharoka".to_string(), "web".to_string()]
    }

    fn quiet_callbacks() -> Callbacks {
        Callbacks { refine: keep(), execute: Arc::new(|_| {}), announce: Arc::new(|_| {}), answer: Arc::new(|_| None), pick: Arc::new(|_, _| None) }
    }

    #[test]
    fn an_allow_with_nothing_waiting_is_explained_and_never_becomes_a_task() {
        let voice = Voice::default();
        let sent = Arc::new(Mutex::new(Vec::new()));
        let seen = sent.clone();
        let callbacks = Callbacks { execute: Arc::new(move |i| seen.lock().unwrap().push(i)), ..quiet_callbacks() };
        voice.submit_text("allow", names(), callbacks).unwrap();
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(20));
            if voice.view().phase != Phase::Working {
                break;
            }
        }
        let view = voice.view();
        assert_eq!(view.phase, Phase::Failed);
        assert!(view.fix.contains("click"), "{}", view.fix);
        assert!(sent.lock().unwrap().is_empty());
    }

    #[test]
    fn plain_words_go_to_the_open_chat_when_one_can_take_them() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), true);
        voice.set_dictation(Some("row:example".into()));
        voice.lock().context.focused = true;
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("good morning".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        let view = voice.view();
        assert!(view.dictate && !view.confirm && view.choices.is_empty());
        assert!(voice.pending().is_none());
    }

    #[test]
    fn dictated_words_are_not_announced_by_the_assistant() {
        let heard = Arc::new(Mutex::new(0));
        let count = heard.clone();
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(|_| {}), announce: Arc::new(move |_| *count.lock().unwrap() += 1), answer: Arc::new(|_| None), pick: Arc::new(|_, _| None) };
        let voice = Voice::default();
        voice.set_dictation(Some("row:example".into()));
        voice.lock().context.focused = true;
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("good morning".into()), &names(), Instant::now(), &callbacks, None, &context);
        assert_eq!(*heard.lock().unwrap(), 0);
        let elsewhere = Voice::default();
        let context = elsewhere.lock().context.clone();
        elsewhere.complete(1, Ok("good morning".into()), &names(), Instant::now(), &callbacks, None, &context);
        assert_eq!(*heard.lock().unwrap(), 1);
    }

    #[test]
    fn do_that_points_at_the_project_that_just_finished() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), false);
        voice.set_recent(Some("Jharoka".into()));
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("now do that again but faster".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert_eq!(voice.view().suggest, "Jharoka");
        let other = Voice::default();
        other.set_context(Some("web".into()), false);
        other.set_recent(Some("Jharoka".into()));
        let context = other.lock().context.clone();
        other.complete(1, Ok("add dark mode to the settings page".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert_eq!(other.view().suggest, "web");
    }

    #[test]
    fn an_open_conversation_continues_in_the_last_project_without_naming_it() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), false);
        voice.set_recent(Some("Jharoka".into()));
        voice.set_sticky(true);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("add dark mode to the settings page".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert_eq!(voice.view().suggest, "Jharoka");
    }

    #[test]
    fn in_an_open_chat_every_sentence_goes_to_that_chat_word_for_word() {
        let voice = Voice::default();
        voice.set_chat(Some("Jharoka".into()));
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("open the settings page and what was the context of the last answer".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        let view = voice.view();
        assert_eq!(view.intent, Some(Intent::Run { project: "Jharoka".into(), prompt: "open the settings page and what was the context of the last answer".into() }));
        assert!(view.confirm);
    }

    #[test]
    fn a_typed_message_in_an_open_chat_is_held_only_briefly() {
        let voice = Voice::default();
        voice.set_chat(Some("Jharoka".into()));
        voice.set_dictation(Some("row:example".into()));
        voice.lock().context.hold = Duration::from_millis(60);
        let sent = Arc::new(Mutex::new(0));
        let counter = sent.clone();
        let mut callbacks = quiet_callbacks();
        callbacks.execute = Arc::new(move |_| *counter.lock().unwrap() += 1);
        voice.submit_text("please continue", names(), callbacks).unwrap();
        std::thread::sleep(Duration::from_millis(900));
        assert_eq!(*sent.lock().unwrap(), 1);
    }

    #[test]
    fn words_for_the_message_box_are_never_routed() {
        let voice = Voice::default();
        voice.set_compose(true);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("and also mention the tests".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        let view = voice.view();
        assert!(view.dictate && !view.confirm && view.transcript == "and also mention the tests");
    }

    #[test]
    fn cockpit_dictation_never_routes_commands_or_answers_to_the_voice_card() {
        let voice = Voice::default();
        voice.set_dictation(Some("row:example".into()));
        voice.set_compose(true);
        voice.set_chat(Some("Jharoka".into()));
        let context = voice.lock().context.clone();
        let calls = Arc::new(Mutex::new(0));
        let seen = calls.clone();
        let callbacks = Callbacks {
            answer: Arc::new(move |_| { *seen.lock().unwrap() += 1; Some(Ok("answered".into())) }),
            execute: Arc::new(|_| panic!("dictation must not execute a task")),
            refine: Arc::new(|_, _| panic!("dictation must not call the assistant")),
            ..quiet_callbacks()
        };
        for text in ["allow", "Ask Claude in Jharoka to fix it"] {
            voice.complete(1, Ok(text.into()), &names(), Instant::now(), &callbacks, None, &context);
            let view = voice.view();
            assert_eq!(view.transcript, text);
            assert_eq!(view.dictation_target.as_deref(), Some("row:example"));
            assert!(view.dictate && !view.confirm);
        }
        assert_eq!(*calls.lock().unwrap(), 0);
    }

    fn options() -> Vec<PickOption> {
        ["Fix login redirect", "Add dashboard charts", "Refactor settings page"].iter().enumerate().map(|(i, t)| PickOption { id: format!("session:{i}"), label: t.to_string(), detail: String::new() }).collect()
    }

    #[test]
    fn spoken_choices_pick_the_recommended_an_ordinal_a_title_or_new() {
        let picks = options();
        assert_eq!(pick_by_words(&picks, "the recommended one"), Some("session:0".into()));
        assert_eq!(pick_by_words(&picks, "go ahead"), Some("session:0".into()));
        assert_eq!(pick_by_words(&picks, "the second one"), Some("session:1".into()));
        assert_eq!(pick_by_words(&picks, "the settings one"), Some("session:2".into()));
        assert_eq!(pick_by_words(&picks, "start a new chat"), Some("new".into()));
        assert_eq!(pick_by_words(&picks, "banana"), None);
    }

    #[test]
    fn an_unclear_chat_choice_is_asked_once_and_answered_by_voice() {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = sent.clone();
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(move |i| log.lock().unwrap().push(i)), announce: Arc::new(|_| {}), answer: Arc::new(|_| None), pick: Arc::new(|_, _| Some(PickPlan::Ask { options: options() })) };
        let voice = Voice::default();
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("Ask Claude in Jharoka to fix the login redirect".into()), &names(), Instant::now(), &callbacks, None, &context);
        assert_eq!(voice.view().picks.len(), 3);
        assert!(voice.view().confirm && !voice.view().hold);
        voice.lock().view.phase = Phase::Working;
        let pending = voice.pending();
        voice.complete(2, Ok("the second one".into()), &names(), Instant::now(), &callbacks, pending.as_ref(), &context);
        assert_eq!(sent.lock().unwrap().len(), 1);
        assert_eq!(voice.take_chosen("Jharoka"), Some("session:1".into()));
    }

    #[test]
    fn a_confident_choice_is_noted_and_remembered_for_the_send() {
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(|_| {}), announce: Arc::new(|_| {}), answer: Arc::new(|_| None), pick: Arc::new(|_, _| Some(PickPlan::Auto { id: "task:t1".into(), label: "Fix login".into(), why: "matches login".into() })) };
        let voice = Voice::default();
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("Ask Claude in Jharoka to fix the login redirect".into()), &names(), Instant::now(), &callbacks, None, &context);
        assert!(voice.view().note.contains("Fix login"));
        assert_eq!(voice.take_chosen("Jharoka"), Some("task:t1".into()));
        assert_eq!(voice.take_chosen("Jharoka"), None);
    }

    #[test]
    fn auto_start_runs_a_spoken_task_in_the_suggested_project_without_asking() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), false);
        voice.set_auto_start(true);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("fix the login bug".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert!(voice.view().hold && voice.view().confirm);
        assert!(voice.pending().is_some());
        let other = Voice::default();
        other.set_context(Some("web".into()), false);
        let context = other.lock().context.clone();
        other.complete(1, Ok("fix the login bug".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert_eq!(other.view().phase, Phase::Ready);
    }

    #[test]
    fn a_held_task_is_sent_after_the_hold_unless_it_is_cancelled() {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = sent.clone();
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(move |i| log.lock().unwrap().push(i)), announce: Arc::new(|_| {}), answer: Arc::new(|_| None), pick: Arc::new(|_, _| None) };
        let make = || {
            let voice = Voice::default();
            voice.set_context(Some("web".into()), false);
            voice.set_auto_start(true);
            voice.lock().context.hold = Duration::from_millis(80);
            let context = voice.lock().context.clone();
            voice.complete(1, Ok("fix the login bug".into()), &names(), Instant::now(), &callbacks, None, &context);
            voice
        };
        let kept = make();
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(sent.lock().unwrap().len(), 1);
        assert_eq!(kept.view().phase, Phase::Working);
        let cancelled = make();
        cancelled.cancel();
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(sent.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_follow_up_answer_is_limited_and_silence_restores_the_question() {
        let voice = Voice::default();
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("fix the login bug".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert!(voice.start_follow_up() && voice.start_follow_up() && !voice.start_follow_up());
        voice.lock().view.phase = Phase::Working;
        voice.complete(2, Ok(String::new()), &names(), Instant::now(), &quiet_callbacks(), Some(&Intent::Unknown { text: "x".into() }), &context);
        assert_eq!((voice.view().phase, voice.view().confirm), (Phase::Ready, true));
        voice.key_pressed();
        assert!(voice.start_follow_up());
    }

    #[test]
    fn auto_start_never_skips_the_confirm_for_stop_or_clone() {
        let voice = Voice::default();
        voice.set_auto_start(true);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("stop Jharoka".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert!(voice.view().confirm);
    }

    #[test]
    fn plain_words_suggest_the_current_project_otherwise() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), true);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("good morning".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        let view = voice.view();
        assert_eq!((view.dictate, view.suggest.as_str(), view.confirm), (false, "web", true));
        assert!(voice.pending().is_some());
    }

    #[test]
    fn spoken_commands_still_win_over_dictation() {
        let voice = Voice::default();
        voice.set_dictation(Some("row:example".into()));
        let context = Context { dictation_target: None, ..voice.lock().context.clone() };
        voice.complete(1, Ok("Ask Claude in Jharoka to fix it".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert!(!voice.view().dictate);
        assert!(matches!(voice.pending(), Some(Intent::Run { .. })));
    }

    fn keep() -> Refine {
        Arc::new(|_, _| None)
    }

    fn run() -> Intent {
        Intent::Run { project: "Jharoka".into(), prompt: "fix it".into() }
    }

    #[test]
    fn a_task_waits_for_confirmation() {
        let (view, step) = settled(3, Ok("Ask Claude in Jharoka to fix it.".into()), &names(), 1500, &keep(), None);
        assert_eq!((view.phase, view.seq, view.confirm, step), (Phase::Ready, 3, true, Step::Show));
        assert_eq!(view.intent, Some(Intent::Run { project: "Jharoka".into(), prompt: "fix it.".into() }));
        assert_eq!(view.took_ms, Some(1500));
    }

    #[test]
    fn opening_and_status_run_without_confirmation() {
        let (view, step) = settled(1, Ok("Open Jharoka".into()), &names(), 10, &keep(), None);
        assert_eq!(step, Step::Execute(Intent::Open { project: "Jharoka".into() }));
        assert!(!view.confirm);
        let (_, step) = settled(1, Ok("what's running".into()), &names(), 10, &keep(), None);
        assert_eq!(step, Step::Execute(Intent::Status));
    }

    #[test]
    fn yes_runs_what_was_waiting_and_no_drops_it() {
        let (_, step) = settled(2, Ok("yes".into()), &names(), 10, &keep(), Some(&run()));
        assert_eq!(step, Step::Execute(run()));
        let (_, step) = settled(2, Ok("never mind".into()), &names(), 10, &keep(), Some(&run()));
        assert_eq!(step, Step::Dismiss);
    }

    #[test]
    fn yes_with_nothing_waiting_is_explained() {
        for word in ["yes", "cancel"] {
            let (view, step) = settled(2, Ok(word.into()), &names(), 10, &keep(), None);
            assert_eq!((view.phase, step), (Phase::Failed, Step::Show));
            assert!(view.error.contains("Nothing is waiting"));
            assert!(view.fix.contains("command"));
        }
    }

    #[test]
    fn plain_words_offer_a_choice_of_projects() {
        let (view, _) = settled(1, Ok("the weather is nice".into()), &names(), 10, &keep(), None);
        assert_eq!(view.choices, names());
        assert!(view.confirm);
        let (view, _) = settled(1, Ok("open Jharoka".into()), &names(), 10, &keep(), None);
        assert!(view.choices.is_empty());
    }

    #[test]
    fn the_smarter_parser_sees_every_sentence_first_except_yes_and_no() {
        let better: Refine = Arc::new(|_, _| Some(Intent::Status));
        let (_, step) = settled(1, Ok("the weather is nice".into()), &names(), 10, &better, None);
        assert_eq!(step, Step::Execute(Intent::Status));
        let (_, step) = settled(1, Ok("Ask Claude in Jharoka to fix it".into()), &names(), 10, &better, None);
        assert_eq!(step, Step::Execute(Intent::Status));
        let waiting = Intent::Run { project: "Jharoka".into(), prompt: "x".into() };
        let (_, step) = settled(1, Ok("yes".into()), &names(), 10, &better, Some(&waiting));
        assert_eq!(step, Step::Execute(waiting.clone()));
        let (_, step) = settled(1, Ok("Ask Claude in Jharoka to fix it".into()), &names(), 10, &keep(), None);
        assert!(matches!(step, Step::Show));
    }

    #[test]
    fn nothing_heard_is_a_failure_with_advice() {
        for raw in ["", "   ", "[BLANK_AUDIO]"] {
            let (view, step) = settled(1, Ok(raw.into()), &names(), 10, &keep(), None);
            assert_eq!((view.phase, step), (Phase::Failed, Step::Show));
            assert!(view.error.contains("didn't catch") && view.intent.is_none());
        }
    }

    #[test]
    fn an_engine_error_is_reported_as_is() {
        let (view, _) = settled(1, Err("The speech engine failed.".into()), &names(), 10, &keep(), None);
        assert_eq!((view.phase, view.error.as_str()), (Phase::Failed, "The speech engine failed."));
    }

    #[test]
    fn only_real_commands_ask_for_confirmation() {
        assert!(needs_confirmation(&run()));
        assert!(needs_confirmation(&Intent::Stop { project: "x".into() }));
        assert!(needs_confirmation(&Intent::Unknown { text: "words".into() }));
        for intent in [Intent::Status, Intent::Open { project: "x".into() }, Intent::Confirm, Intent::Cancel, Intent::Unknown { text: String::new() }] {
            assert!(!needs_confirmation(&intent), "{intent:?}");
        }
    }

    #[test]
    fn a_plain_sentence_becomes_a_task_in_the_chosen_project() {
        let unknown = Intent::Unknown { text: "fix the login bug".into() };
        assert_eq!(resolve_choice(unknown.clone(), Some("web"), &names()).unwrap(), Intent::Run { project: "web".into(), prompt: "fix the login bug".into() });
        assert!(resolve_choice(unknown.clone(), None, &names()).is_err());
        assert!(resolve_choice(unknown, Some("../evil"), &names()).is_err());
        assert_eq!(resolve_choice(run(), None, &names()).unwrap(), run());
    }

    #[test]
    fn spoken_lines_are_short_and_only_for_things_that_need_an_answer() {
        let (ready, _) = settled(1, Ok("Ask Claude in Jharoka to fix it".into()), &names(), 10, &keep(), None);
        assert_eq!(spoken(&ready).unwrap(), "Send this to Jharoka? Say yes to confirm.");
        let (open, _) = settled(1, Ok("open Jharoka".into()), &names(), 10, &keep(), None);
        assert_eq!(spoken(&open), None);
        let (plain, _) = settled(1, Ok("good morning".into()), &names(), 10, &keep(), None);
        assert!(spoken(&plain).unwrap().contains("Pick a project"));
        assert_eq!(spoken(&failed(1, "No microphone was found.".into(), None)).unwrap(), "No microphone was found.");
        assert_eq!(spoken(&View { phase: Phase::Done, outcome: "Opened Jharoka.".into(), ..blank(1) }).unwrap(), "Opened Jharoka.");
        assert_eq!(spoken(&blank(1)), None);
    }

    #[test]
    fn written_commands_follow_the_same_path_as_spoken_ones() {
        let voice = Voice::default();
        let seen: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
        let log = seen.clone();
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(|_| {}), announce: Arc::new(move |v| log.lock().unwrap().push(v.transcript.clone())), answer: Arc::new(|_| None), pick: Arc::new(|_, _| None) };
        voice.submit_text("  Ask Claude in Jharoka to fix it  ", names(), callbacks.clone()).unwrap();
        for _ in 0..100 {
            if voice.view().phase == Phase::Ready {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let view = voice.view();
        assert_eq!((view.phase, view.confirm), (Phase::Ready, true));
        assert_eq!(view.transcript, "Ask Claude in Jharoka to fix it");
        assert_eq!(voice.pending(), Some(Intent::Run { project: "Jharoka".into(), prompt: "fix it".into() }));
        assert_eq!(seen.lock().unwrap().len(), 1);
        for bad in ["", "   "] {
            assert!(voice.submit_text(bad, names(), callbacks.clone()).is_err());
        }
        voice.lock().view.phase = Phase::Listening;
        assert!(voice.submit_text("open Jharoka", names(), callbacks).is_err());
    }

    #[test]
    fn ending_without_recording_changes_nothing() {
        let voice = Voice::default();
        let dir = std::env::temp_dir().join(format!("jharoka-voice-{}", std::process::id()));
        let callbacks = Callbacks { refine: keep(), execute: Arc::new(|_| {}), announce: Arc::new(|_| {}), answer: Arc::new(|_| None), pick: Arc::new(|_, _| None) };
        voice.end(Speech::new(dir), "fast".into(), vec![], callbacks);
        assert_eq!(voice.view().phase, Phase::Idle);
    }

    #[test]
    fn answers_walk_through_working_to_done_or_failed() {
        let voice = Voice::default();
        voice.lock().pending = Some(run());
        voice.lock().view = View { phase: Phase::Ready, confirm: true, seq: 4, ..blank(4) };
        assert_eq!(voice.take_pending(None, &names()).unwrap(), run());
        assert_eq!((voice.view().phase, voice.pending()), (Phase::Working, None));
        assert!(voice.take_pending(None, &names()).is_err());
        voice.finish_ok("Started a task in Jharoka.".into());
        let view = voice.view();
        assert_eq!((view.phase, view.outcome.as_str(), view.seq), (Phase::Done, "Started a task in Jharoka.", 4));
        voice.finish_err("The project's folder is unknown.".into());
        assert_eq!(voice.view().phase, Phase::Failed);
    }

    #[test]
    fn every_failure_comes_with_advice() {
        for error in ["No microphone was found.", "Voice input isn't set up yet.", "I didn't catch anything.", "Nothing is waiting for a yes or a no.", "Still working on the last recording.", "This project's folder is unknown.", "The speech engine failed."] {
            assert!(failed(1, error.into(), None).fix.len() > 20, "{error}");
        }
        assert!(fix_for("No microphone was found.").contains("Privacy"));
        assert!(!fix_for("The latest chat is running in a terminal.").contains("speech files"));
        assert!(fix_for("The speech engine failed.").contains("speech files"));
    }

    #[test]
    fn cancelling_returns_to_idle_and_keeps_the_sequence() {
        let voice = Voice::default();
        voice.lock().since = Some(Instant::now());
        voice.lock().pending = Some(run());
        voice.lock().view = View { phase: Phase::Ready, transcript: "x".into(), ..blank(7) };
        voice.cancel();
        let view = voice.view();
        assert_eq!((view.phase, view.seq, view.transcript.as_str()), (Phase::Idle, 7, ""));
        assert!(voice.listening_for().is_none() && voice.pending().is_none());
    }

    #[test]
    fn words_that_arrive_after_a_cancel_are_dropped() {
        let voice = Voice::default();
        voice.set_dictation(Some("row:example".into()));
        let context = voice.lock().context.clone();
        voice.lock().view = View { phase: Phase::Working, ..blank(3) };
        voice.cancel();
        voice.complete(3, Ok("good morning".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        assert_eq!(voice.view().phase, Phase::Idle);
    }

    #[test]
    fn a_fragment_is_not_offered_as_a_task() {
        let voice = Voice::default();
        voice.set_context(Some("web".into()), false);
        let context = voice.lock().context.clone();
        voice.complete(1, Ok("So in the".into()), &names(), Instant::now(), &quiet_callbacks(), None, &context);
        let view = voice.view();
        assert_eq!(view.phase, Phase::Failed, "{:?}", view.intent);
        assert!(view.error.contains("So in the"));
        assert!(view.fix.contains("key held"));
        assert!(voice.pending().is_none());
    }
}
