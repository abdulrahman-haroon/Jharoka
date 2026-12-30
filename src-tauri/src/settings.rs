//! AgentPulse's own settings (`<app data>/settings.json`). Validated on every save;
//! a missing or unreadable file falls back to defaults (push stays off).

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct PushSettings {
    /// Off by default: this is the only feature that sends data off the machine.
    pub enabled: bool,
    /// ntfy server; https only.
    pub server: String,
    /// On ntfy.sh, anyone who knows the topic can read it, so it must be long and random.
    pub topic: String,
    pub on_done: bool,
    pub on_needs_you: bool,
    /// Include project name and Claude's question. Off = generic text only.
    pub include_details: bool,
    /// Add the end of the agent's last message to "finished" pushes. Conversation text, so its
    /// own opt-in.
    pub include_reply: bool,
}

impl Default for PushSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            server: "https://ntfy.sh".into(),
            topic: String::new(),
            on_done: true,
            on_needs_you: true,
            include_details: false,
            include_reply: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct VoiceSettings {
    /// Off by default. When on, holding the hotkey records from the microphone until it is released.
    pub enabled: bool,
    pub hotkey: String,
    pub model: String,
    /// "hold": record while the key is down. "toggle": one press starts, the next press stops.
    pub mode: String,
    /// Off by default. Unclear sentences go to Claude (the user's own plan) to work out the command.
    pub smart: bool,
    /// Off by default. A spoken task for a project starts at once, or goes to that project's open chat, with no card to confirm.
    pub auto_start: bool,
    /// Off by default. In toggle mode the recording ends by itself after three seconds of silence; otherwise only the talk key or the Done button ends it.
    pub auto_end: bool,
    /// Off by default. After Jharoka asks a spoken question the microphone opens briefly for the answer.
    pub follow_up: bool,
    /// Which Claude model understands loose sentences and answers questions: "haiku" (cheapest) or "sonnet".
    pub assistant_model: String,
    /// Which agent understands loose sentences and answers questions: "claude", "copilot" or "codex".
    pub assistant: String,
    /// The model for Copilot or Codex as that tool names it; empty uses the tool's own default.
    pub assistant_model_other: String,
    pub assistant_effort: String,
}

impl Default for VoiceSettings {
    fn default() -> Self {
        Self { enabled: false, hotkey: "Ctrl+Shift+Alt+Space".into(), model: "fast".into(), mode: "hold".into(), smart: false, auto_start: false, auto_end: false, follow_up: false, assistant_model: "haiku".into(), assistant: "claude".into(), assistant_model_other: String::new(), assistant_effort: String::new() }
    }
}

pub fn validate_voice(v: &VoiceSettings) -> Result<(), String> {
    if !matches!(v.model.as_str(), "fast" | "accurate") {
        return Err("Unknown speech model.".into());
    }
    if !["hold", "toggle"].contains(&v.mode.as_str()) {
        return Err("The talk key works by holding it or by pressing it to start and stop.".into());
    }
    if !matches!(v.assistant_model.as_str(), "haiku" | "sonnet") {
        return Err("The assistant model is haiku or sonnet.".into());
    }
    if !matches!(v.assistant.as_str(), "claude" | "copilot" | "codex") {
        return Err("The assistant is Claude, Copilot or Codex.".into());
    }
    if v.assistant_model_other.len() > 40 || !v.assistant_model_other.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-')) {
        return Err("That model name has characters a model name does not use.".into());
    }
    if !v.assistant_effort.is_empty() && !crate::actions::EFFORTS.contains(&v.assistant_effort.as_str()) {
        return Err("That isn't an effort level.".into());
    }
    let parts: Vec<&str> = v.hotkey.split('+').collect();
    let modifiers = parts.iter().take(parts.len().saturating_sub(1)).filter(|p| matches!(p.to_ascii_lowercase().as_str(), "ctrl" | "control" | "alt" | "shift" | "super" | "win" | "cmd")).count();
    if v.hotkey.len() > 40 || modifiers == 0 || modifiers + 1 != parts.len() || v.hotkey.parse::<tauri_plugin_global_shortcut::Shortcut>().is_err() {
        return Err("The talk key needs at least one modifier (Ctrl, Alt or Shift) and one key, for example Ctrl+Shift+Alt+Space.".into());
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SpeakSettings {
    /// Off by default. Short spoken lines when an agent finishes or needs you, and answers to voice commands.
    pub enabled: bool,
    /// "windows" (the voices Windows ships) or "piper" (a downloaded natural voice).
    pub engine: String,
    pub voice: String,
    pub piper_voice: String,
    pub rate: i32,
    /// 0 to 100.
    pub volume: i32,
    pub on_done: bool,
    pub on_needs_you: bool,
    pub replies: bool,
}

impl Default for SpeakSettings {
    fn default() -> Self {
        Self { enabled: false, engine: "windows".into(), voice: String::new(), piper_voice: "amy".into(), rate: 0, volume: 60, on_done: true, on_needs_you: true, replies: true }
    }
}

impl SpeakSettings {
    pub fn wanted(&self, kind: crate::events::AlertKind) -> bool {
        self.enabled && match kind {
            crate::events::AlertKind::Done => self.on_done,
            crate::events::AlertKind::NeedsYou => self.on_needs_you,
            crate::events::AlertKind::Notice => false,
        }
    }
}

pub fn validate_speak(s: &SpeakSettings) -> Result<(), String> {
    if !(-10..=10).contains(&s.rate) {
        return Err("Speaking speed must be between -10 and 10.".into());
    }
    if !["windows", "piper"].contains(&s.engine.as_str()) || crate::piper::voice(&s.piper_voice).is_none() {
        return Err("Unknown voice engine.".into());
    }
    if s.voice.len() > 80 || !s.voice.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '.' | '(' | ')' | '_' | ',')) {
        return Err("Unknown voice.".into());
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct ApprovalSettings {
    /// Off by default. When on, Claude Code's permission prompts appear here first.
    pub enabled: bool,
    /// How long the hook waits for an answer here before Claude Code shows its own prompt.
    pub wait_seconds: u64,
}

impl Default for ApprovalSettings {
    fn default() -> Self {
        Self { enabled: false, wait_seconds: 60 }
    }
}

/// Kept below the hook timeout registered in settings.json (see hooks::PERMISSION_HOOK_TIMEOUT).
pub const MAX_APPROVAL_WAIT: u64 = 300;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SoundSettings {
    /// On by default: an alert you can't hear is easy to miss (app toasts are silent).
    pub enabled: bool,
    pub on_done: bool,
    pub on_needs_you: bool,
}

impl Default for SoundSettings {
    fn default() -> Self {
        Self { enabled: true, on_done: true, on_needs_you: true }
    }
}

impl SoundSettings {
    pub fn wanted(&self, kind: crate::events::AlertKind) -> bool {
        self.enabled && if kind == crate::events::AlertKind::Done { self.on_done } else { self.on_needs_you }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct LimitSettings {
    /// Copilot plan, for the monthly AI-credit bar: "" (off), "pro", "pro_plus", "max", "custom".
    pub copilot_plan: String,
    /// Monthly AI credits when the plan is "custom" (e.g. a Business seat's budget).
    pub copilot_custom_credits: u64,
    /// Dollar budgets that make 100 % of Claude's 5-hour and weekly limits, worked out when the user
    /// calibrates against Claude's own usage screen. 0 = not calibrated.
    pub claude_five_hour_usd: f64,
    pub claude_weekly_usd: f64,
    /// Any one moment Claude's weekly limit reset; the weeks repeat from it.
    pub claude_week_reset: Option<String>,
    /// Turns off asking Claude Code for the real usage numbers (`claude -p /usage`, no tokens spent).
    pub claude_probe_off: bool,
}

impl LimitSettings {
    pub fn calibration(&self) -> crate::limits::Calibration {
        crate::limits::Calibration {
            five_hour_usd: self.claude_five_hour_usd,
            weekly_usd: self.claude_weekly_usd,
            week_reset: self.claude_week_reset.as_deref().and_then(|t| t.parse().ok()),
        }
    }

    /// Included monthly AI credits (base + flex) per GitHub's individual plans table,
    /// docs.github.com "Usage-based billing for individuals", checked 2026-11-27.
    pub fn copilot_allowance(&self) -> Option<u64> {
        match self.copilot_plan.as_str() {
            "pro" => Some(1_500),
            "pro_plus" => Some(7_000),
            "max" => Some(20_000),
            "custom" if self.copilot_custom_credits > 0 => Some(self.copilot_custom_credits),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct GithubSettings {
    /// Off by default: turning it on lets Jharoka run read-only `gh` queries for your projects' repos.
    pub enabled: bool,
    /// Also query as the other accounts `gh` is signed in with, for repos the active one cannot see.
    pub all_accounts: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct HistorySettings {
    /// Off by default: it keeps a second copy of conversation text, in AgentPulse's own folder.
    pub keep: bool,
}

/// AgentPulse's own alerts (see alerts.rs). 0 = off.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct AlertSettings {
    /// A working session with nothing new for this many minutes.
    pub stuck_minutes: u64,
    /// Estimated cost in USD.
    pub daily_budget: f64,
    pub monthly_budget: f64,
    /// Per project per day.
    pub project_budget: f64,
    /// Plan usage at or above this.
    pub limit_percent: u8,
    pub weekly_digest: bool,
    pub quiet_enabled: bool,
    /// "HH:MM", local time. From later than to = over midnight.
    pub quiet_from: String,
    pub quiet_to: String,
    pub quiet_allow_needs_you: bool,
}

impl Default for AlertSettings {
    fn default() -> Self {
        Self {
            stuck_minutes: 0,
            daily_budget: 0.0,
            monthly_budget: 0.0,
            project_budget: 0.0,
            limit_percent: 0,
            weekly_digest: false,
            quiet_enabled: false,
            quiet_from: "22:00".into(),
            quiet_to: "07:00".into(),
            quiet_allow_needs_you: true,
        }
    }
}

impl AlertSettings {
    pub fn quiet_at(&self, t: jiff::civil::Time) -> bool {
        let (Ok(from), Ok(to)) = (self.quiet_from.parse::<jiff::civil::Time>(), self.quiet_to.parse::<jiff::civil::Time>()) else { return false };
        self.quiet_enabled && if from <= to { t >= from && t < to } else { t >= from || t < to }
    }

    /// Sound and phone push are held back; the desktop notification still shows.
    pub fn silences(&self, kind: crate::events::AlertKind, t: jiff::civil::Time) -> bool {
        self.quiet_at(t) && !(self.quiet_allow_needs_you && kind == crate::events::AlertKind::NeedsYou)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub alerts: AlertSettings,
    pub history: HistorySettings,
    pub push: PushSettings,
    pub approvals: ApprovalSettings,
    pub sound: SoundSettings,
    pub limits: LimitSettings,
    pub github: GithubSettings,
    pub voice: VoiceSettings,
    pub speak: SpeakSettings,
    pub packs: PackSettings,
    pub remote_control: bool,
    pub undo_snapshots: bool,
    pub local_models: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct PackSettings {
    pub auto: bool,
    pub no_comments: bool,
    pub save_tokens: bool,
}

impl Default for PackSettings {
    fn default() -> Self {
        PackSettings { auto: true, no_comments: true, save_tokens: true }
    }
}

pub fn validate_push(p: &PushSettings) -> Result<(), String> {
    let t = &p.topic;
    if t.len() < 12 || t.len() > 64 || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Topic must be 12–64 letters, digits, '-' or '_'. Use the generated one: a short topic can be guessed and read by anyone.".into());
    }
    let url = reqwest::Url::parse(&p.server).map_err(|_| "Server must be a valid URL.".to_string())?;
    if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err("Server must be a plain https:// address, e.g. https://ntfy.sh".into());
    }
    Ok(())
}

pub fn validate(s: &Settings) -> Result<(), String> {
    let a = &s.alerts;
    if a.stuck_minutes != 0 && !(2..=240).contains(&a.stuck_minutes) {
        return Err("Stuck alert must be 0 (off) or 2 to 240 minutes.".into());
    }
    if [a.daily_budget, a.monthly_budget, a.project_budget].iter().any(|b| !b.is_finite() || *b < 0.0) {
        return Err("Budgets must be 0 (off) or a positive amount.".into());
    }
    if a.limit_percent > 100 {
        return Err("Plan limit warning must be 0 (off) to 100%.".into());
    }
    if [&a.quiet_from, &a.quiet_to].iter().any(|t| t.parse::<jiff::civil::Time>().is_err()) {
        return Err("Quiet hours need a start and end time.".into());
    }
    if s.push.enabled {
        validate_push(&s.push)?;
    }
    validate_voice(&s.voice)?;
    validate_speak(&s.speak)?;
    if !(15..=MAX_APPROVAL_WAIT).contains(&s.approvals.wait_seconds) {
        return Err(format!("Approval wait must be between 15 and {MAX_APPROVAL_WAIT} seconds."));
    }
    if !["", "pro", "pro_plus", "max", "custom"].contains(&s.limits.copilot_plan.as_str()) {
        return Err("Unknown Copilot plan.".into());
    }
    if s.limits.copilot_plan == "custom" && !(1..=10_000_000).contains(&s.limits.copilot_custom_credits) {
        return Err("Enter your monthly AI credits (a whole number above 0).".into());
    }
    let budget_ok = |v: f64| v.is_finite() && (0.0..=1_000_000.0).contains(&v);
    if !budget_ok(s.limits.claude_five_hour_usd) || !budget_ok(s.limits.claude_weekly_usd) {
        return Err("Claude budgets must be between $0 and $1,000,000.".into());
    }
    if s.limits.claude_week_reset.as_deref().is_some_and(|t| t.parse::<jiff::Timestamp>().is_err()) {
        return Err("Claude's weekly reset time is not a valid date.".into());
    }
    Ok(())
}

pub fn load(path: &Path) -> Settings {
    fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<Settings>(&t).ok())
        .filter(|s| validate(s).is_ok())
        .unwrap_or_default()
}

pub fn save(path: &Path, s: &Settings) -> Result<(), String> {
    validate(s)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push(server: &str, topic: &str) -> PushSettings {
        PushSettings { enabled: true, server: server.into(), topic: topic.into(), ..Default::default() }
    }

    #[test]
    fn the_talk_key_needs_a_modifier_and_a_key() {
        let voice = |hotkey: &str, model: &str| VoiceSettings { enabled: true, hotkey: hotkey.into(), model: model.into(), mode: "hold".into(), smart: false, auto_start: false, auto_end: false, follow_up: false, assistant_model: "haiku".into(), assistant: "claude".into(), assistant_model_other: String::new(), assistant_effort: String::new() };
        for ok in ["Ctrl+Shift+Alt+Space", "Ctrl+Alt+V", "Alt+F9", "Shift+Ctrl+K"] {
            assert!(validate_voice(&voice(ok, "fast")).is_ok(), "{ok}");
        }
        for bad in ["", "Space", "V", "Ctrl", "Ctrl+", "Ctrl+Shift", "Ctrl++V", "Ctrl+Nonsense", "Ctrl+Alt+V+B", &"Ctrl+".repeat(20)] {
            assert!(validate_voice(&voice(bad, "fast")).is_err(), "{bad}");
        }
        assert!(validate_voice(&voice("Ctrl+Alt+V", "huge")).is_err());
        assert!(validate_voice(&VoiceSettings::default()).is_ok());
        assert!(validate_voice(&VoiceSettings { mode: "toggle".into(), ..Default::default() }).is_ok());
        assert!(validate_voice(&VoiceSettings { mode: "always".into(), ..Default::default() }).is_err());
    }

    #[test]
    fn spoken_replies_are_off_until_asked_for_and_validated() {
        let mut speak = SpeakSettings::default();
        assert!(!speak.wanted(crate::events::AlertKind::Done));
        speak.enabled = true;
        assert!(speak.wanted(crate::events::AlertKind::Done) && speak.wanted(crate::events::AlertKind::NeedsYou));
        assert!(!speak.wanted(crate::events::AlertKind::Notice));
        speak.on_done = false;
        assert!(!speak.wanted(crate::events::AlertKind::Done));
        assert!(validate_speak(&SpeakSettings { voice: "Microsoft Zira Desktop".into(), rate: 3, ..Default::default() }).is_ok());
        assert!(validate_speak(&SpeakSettings { engine: "piper".into(), piper_voice: "ryan".into(), ..Default::default() }).is_ok());
        for bad in [SpeakSettings { rate: 11, ..Default::default() }, SpeakSettings { rate: -11, ..Default::default() }, SpeakSettings { voice: "x;rm".into(), ..Default::default() }, SpeakSettings { voice: "v".repeat(81), ..Default::default() }, SpeakSettings { engine: "cloud".into(), ..Default::default() }, SpeakSettings { piper_voice: "../x".into(), ..Default::default() }] {
            assert!(validate_speak(&bad).is_err());
        }
    }

    #[test]
    fn validates_topic_and_server() {
        assert!(validate_push(&push("https://ntfy.sh", "agentpulse-k3J9xQ2mPz7a")).is_ok());
        assert!(validate_push(&push("https://ntfy.example.com/", "agentpulse-k3J9xQ2mPz7a")).is_ok());
        assert!(validate_push(&push("https://ntfy.sh", "test")).is_err()); // guessable
        assert!(validate_push(&push("https://ntfy.sh", "agentpulse k3J9xQ2mPz7a")).is_err());
        assert!(validate_push(&push("http://ntfy.sh", "agentpulse-k3J9xQ2mPz7a")).is_err());
        assert!(validate_push(&push("https://user:pw@ntfy.sh", "agentpulse-k3J9xQ2mPz7a")).is_err());
        assert!(validate_push(&push("https://ntfy.sh?x=1", "agentpulse-k3J9xQ2mPz7a")).is_err());
        assert!(validate_push(&push("file:///etc/passwd", "agentpulse-k3J9xQ2mPz7a")).is_err());
    }

    #[test]
    fn sound_defaults_on_for_older_settings_files() {
        use crate::events::AlertKind;
        let s: Settings = serde_json::from_str(r#"{"push":{"enabled":false}}"#).unwrap();
        assert!(s.sound.wanted(AlertKind::Done) && s.sound.wanted(AlertKind::NeedsYou));
        let quiet = SoundSettings { on_done: false, ..Default::default() };
        assert!(!quiet.wanted(AlertKind::Done) && quiet.wanted(AlertKind::NeedsYou));
        assert!(!SoundSettings { enabled: false, ..Default::default() }.wanted(AlertKind::NeedsYou));
    }

    #[test]
    fn quiet_hours_wrap_midnight_and_can_let_needs_you_through() {
        use crate::events::AlertKind;
        let t = |h| jiff::civil::time(h, 0, 0, 0);
        let q = AlertSettings { quiet_enabled: true, ..Default::default() }; // 22:00-07:00
        assert!(q.quiet_at(t(23)) && q.quiet_at(t(3)) && !q.quiet_at(t(7)) && !q.quiet_at(t(12)));
        assert!(q.silences(AlertKind::Done, t(23)) && !q.silences(AlertKind::NeedsYou, t(23)));
        assert!(!AlertSettings::default().quiet_at(t(23)));
        let day = AlertSettings { quiet_from: "09:00".into(), quiet_to: "17:00".into(), ..q.clone() };
        assert!(day.quiet_at(t(9)) && !day.quiet_at(t(17)) && !day.quiet_at(t(3)));
        let bad = AlertSettings { quiet_from: "late".into(), ..q };
        assert!(validate(&Settings { alerts: bad, ..Default::default() }).is_err());
    }

    #[test]
    fn copilot_plan_allowance_and_validation() {
        let plan = |p: &str, c| Settings { limits: LimitSettings { copilot_plan: p.into(), copilot_custom_credits: c, ..Default::default() }, ..Default::default() };
        assert_eq!(Settings::default().limits.copilot_allowance(), None);
        assert_eq!(plan("pro_plus", 0).limits.copilot_allowance(), Some(7_000));
        assert_eq!(plan("custom", 3_000).limits.copilot_allowance(), Some(3_000));
        assert!(validate(&plan("custom", 3_000)).is_ok());
        assert!(validate(&plan("custom", 0)).is_err());
        assert!(validate(&plan("enterprise-ultra", 0)).is_err());
    }

    #[test]
    fn disabled_push_needs_no_topic_and_bad_files_fall_back() {
        assert!(validate(&Settings::default()).is_ok());
        let dir = std::env::temp_dir().join(format!("agentpulse-settings-{}", std::process::id()));
        let p = dir.join("settings.json");
        assert_eq!(load(&p), Settings::default()); // missing
        let mut s = Settings::default();
        s.push = push("https://ntfy.sh", "agentpulse-k3J9xQ2mPz7a");
        save(&p, &s).unwrap();
        assert_eq!(load(&p), s);
        fs::write(&p, r#"{"push":{"enabled":true,"topic":"x"}}"#).unwrap(); // invalid → defaults
        assert_eq!(load(&p), Settings::default());
        assert!(save(&p, &Settings { push: push("http://x", "short"), ..Default::default() }).is_err());
        let mut too_long = Settings::default();
        too_long.approvals.wait_seconds = 3600;
        assert!(save(&p, &too_long).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
