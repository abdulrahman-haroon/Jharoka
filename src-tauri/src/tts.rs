use crate::actions;
use crate::events::{Alert, AlertKind};
use std::sync::{Arc, Mutex};

const MAX_SPOKEN_CHARS: usize = 240;
const MAX_REPLY_CHARS: usize = 320;
const CODE_RATIO: f32 = 0.25;

#[derive(Default, Clone)]
pub struct Tts {
    speaking: Arc<Mutex<Option<u32>>>,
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

impl Tts {
    pub fn stop(&self) {
        if let Some(pid) = self.speaking.lock().ok().and_then(|mut p| p.take()) {
            let _ = actions::kill_tree(pid);
        }
    }

    pub fn speak(&self, text: &str, voice: &str, rate: i32) {
        let spoken = sanitize(text);
        if spoken.is_empty() {
            return;
        }
        self.stop();
        let Ok(mut child) = actions::spawn_speech(&spoken, voice, rate) else { return };
        let pid = child.id();
        if let Ok(mut current) = self.speaking.lock() {
            *current = Some(pid);
        }
        let speaking = self.speaking.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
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
