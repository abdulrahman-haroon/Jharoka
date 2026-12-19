use serde::Serialize;

const MAX_PHRASE_WORDS: usize = 4;
const TRIGGERS: [&str; 7] = ["in", "on", "for", "inside", "into", "open", "project"];
const OPENERS: [&str; 5] = ["open", "launch", "switch", "go", "select"];
const LEADING_FILLER: [&str; 14] = ["please", "can", "could", "you", "ask", "tell", "have", "get", "claude", "to", "and", "then", "that", "just"];
const JOINERS: [&str; 6] = ["and", "then", "to", "that", "please", "so"];
const CONFIRM_PHRASES: [&str; 14] = ["yes", "yeah", "yep", "confirm", "go ahead", "do it", "start", "start it", "start the task", "okay", "ok", "sure", "proceed", "go"];
const CANCEL_PHRASES: [&str; 9] = ["no", "nope", "cancel", "cancel that", "never mind", "nevermind", "forget it", "abort", "stop"];
const STATUS_PHRASES: [&str; 8] = ["status", "whats running", "what is running", "whats running right now", "what is running right now", "what is happening", "whats happening", "anything running"];

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Intent {
    Run { project: String, prompt: String },
    Open { project: String },
    Clone { repo: String },
    Stop { project: String },
    Compare { project: String, prompt: String },
    Confirm,
    Cancel,
    Status,
    Recall { what: String, project: Option<String> },
    Launch { tool: String, project: Option<String> },
    Explore { what: String, project: Option<String>, query: String },
    OpenApp { name: String },
    Say { text: String },
    Unknown { text: String },
}

struct Word {
    shown: String,
    key: String,
}

fn words(text: &str) -> Vec<Word> {
    text.split_whitespace()
        .filter_map(|raw| {
            let shown = raw.trim_matches(|c: char| !(c.is_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '\''))).to_string();
            let key: String = shown.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
            (!key.is_empty()).then_some(Word { shown, key })
        })
        .collect()
}

/// Whether the words ask Jharoka to look at what is on the screen: `Some(true)` for the whole screen,
/// `Some(false)` for the window in front.
pub fn screen_request(text: &str) -> Option<bool> {
    let t = text.to_lowercase().replace(['\u{2019}', '\''], "");
    const WORDS: [&str; 14] = ["my screen", "this screen", "the screen", "my current view", "current view", "what im seeing", "what i am seeing", "what i see", "what im looking at", "what i am looking at", "this window", "my window", "screenshot", "look at this"];
    WORDS.iter().any(|w| t.contains(w)).then(|| t.contains("screen") && !t.contains("screenshot") && !t.contains("window"))
}

pub fn clean_transcript(raw: &str) -> String {
    let mut out = String::new();
    let mut depth = 0u32;
    for c in raw.chars() {
        match c {
            '[' | '(' => depth += 1,
            ']' | ')' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let above = row[j + 1];
            row[j + 1] = (diagonal + usize::from(ca != cb)).min(row[j] + 1).min(above + 1);
            diagonal = above;
        }
    }
    row[b.len()]
}

fn tolerance(len: usize) -> usize {
    match len {
        0..=3 => 0,
        4..=6 => 1,
        _ => 2,
    }
}

fn match_project(heard: &str, projects: &[(String, String)]) -> Option<usize> {
    let mut scored: Vec<(usize, usize)> = projects
        .iter()
        .enumerate()
        .map(|(i, (_, key))| (distance(heard, key), i))
        .filter(|(d, i)| *d <= tolerance(projects[*i].1.chars().count()))
        .collect();
    scored.sort();
    match scored.as_slice() {
        [] => None,
        [(_, i)] => Some(*i),
        [(best, i), (next, _), ..] => (best < next).then_some(*i),
    }
}

fn launch(ws: &[Word], whole: &str, project_names: &[String]) -> Option<Intent> {
    let first = ws.first().map(|w| w.key.as_str()).unwrap_or_default();
    if !matches!(first, "open" | "launch" | "start" | "show" | "bring" | "take" | "run" | "see" | "view" | "what") {
        return None;
    }
    let compact: String = ws.iter().map(|w| w.key.as_str()).collect();
    let tool = if compact.contains("visualstudiocode") || compact.contains("vscode") || compact.ends_with("incode") {
        "vscode"
    } else if compact.contains("visualstudio") {
        "visualstudio"
    } else if compact.contains("terminal") || compact.contains("powershell") || compact.contains("commandprompt") {
        "terminal"
    } else if compact.contains("explorer") || compact.contains("openthefolder") || compact.contains("showthefolder") {
        "explorer"
    } else if whole.contains("what changed") || whole.contains("what did you change") || (compact.contains("changes") && matches!(first, "show" | "see" | "view" | "open")) {
        return Some(Intent::Recall { what: "show".into(), project: project_in(ws, project_names) });
    } else {
        return None;
    };
    Some(Intent::Launch { tool: tool.into(), project: project_in(ws, project_names) })
}

fn project_in(ws: &[Word], project_names: &[String]) -> Option<String> {
    match crate::names::find_in_sentence(&words_text(ws), project_names) {
        (crate::names::Match::Sure(i), _) => Some(project_names[i].clone()),
        _ => None,
    }
}

fn recall(ws: &[Word], whole: &str, project_names: &[String]) -> Option<Intent> {
    let has = |list: &[&str]| ws.iter().any(|w| list.contains(&w.key.as_str()));
    let first = ws.first().map(|w| w.key.as_str()).unwrap_or_default();
    let subject = has(&["response", "reply", "result", "answer", "it", "that"]) || whole.contains("what it said") || whole.contains("what you said");
    let place = has(&["window", "chat", "session", "conversation", "there"]);
    let what = if matches!(first, "show" | "display" | "bring") && subject {
        "show"
    } else if (matches!(first, "open" | "switch" | "go" | "take" | "focus") && (place || matches!(ws.get(1).map(|w| w.key.as_str()), Some("it" | "that")) && ws.len() <= 3)) || whole.starts_with("take me there") {
        "window"
    } else if (first == "read" && subject) || whole.starts_with("what did it say") || whole.starts_with("what was the response") || whole.starts_with("what did you say") {
        "read"
    } else {
        return None;
    };
    let project = match crate::names::find_in_sentence(&words_text(ws), project_names) {
        (crate::names::Match::Sure(i), _) => Some(project_names[i].clone()),
        _ => None,
    };
    Some(Intent::Recall { what: what.into(), project })
}

const QUERY_FILLER: [&str; 17] = ["the", "a", "an", "file", "files", "folder", "called", "named", "for", "my", "in", "inside", "of", "project", "is", "where", "wheres"];

fn explore(ws: &[Word], whole: &str, project_names: &[String]) -> Option<Intent> {
    let first = ws.first().map(|w| w.key.as_str()).unwrap_or_default();
    let has = |k: &str| ws.iter().any(|w| w.key == k);
    let last = ws.last().map(|w| w.key.as_str()).unwrap_or_default();
    let (what, query_from) = if (whole.starts_with("what is") && has("about")) || whole.starts_with("tell me about") || (whole.starts_with("what does") && last == "do") || (matches!(first, "describe" | "summarize" | "explain") && ws.len() > 1 && ws.len() <= 6) {
        ("about", None)
    } else if whole.contains("last commit") || whole.contains("latest commit") || whole.contains("recent commits") || whole.contains("what did i commit") {
        ("commits", None)
    } else if whole.starts_with("what branch") || whole.starts_with("which branch") || whole.contains("branch am i on") || whole.contains("branch is it on") {
        ("branch", None)
    } else if whole.starts_with("where is") || whole.starts_with("wheres") || whole.starts_with("locate") || (first == "find" && (has("file") || has("files") || has("folder"))) {
        ("find", Some(1))
    } else {
        return None;
    };
    let text = words_text(ws);
    let (project, span) = match crate::names::find_in_sentence(&text, project_names) {
        (crate::names::Match::Sure(i), span) => (Some(project_names[i].clone()), span),
        _ => (None, None),
    };
    let query = query_from.map_or(String::new(), |from| {
        ws.iter()
            .enumerate()
            .filter(|(i, w)| *i >= from && span.is_none_or(|(a, b)| *i < a || *i >= b) && !QUERY_FILLER.contains(&w.key.as_str()))
            .map(|(_, w)| w.shown.as_str())
            .collect::<Vec<_>>()
            .join(" ")
    });
    if what == "find" && query.is_empty() {
        return None;
    }
    Some(Intent::Explore { what: what.into(), project, query })
}

fn words_text(ws: &[Word]) -> String {
    ws.iter().map(|w| w.shown.as_str()).collect::<Vec<_>>().join(" ")
}

fn skip_articles(ws: &[Word], mut from: usize) -> usize {
    while ws.get(from).is_some_and(|w| matches!(w.key.as_str(), "the" | "project" | "my")) {
        from += 1;
    }
    from
}

fn best_phrase(ws: &[Word], from: usize, projects: &[(String, String)]) -> Option<(usize, usize)> {
    let mut best: Option<(usize, usize, usize)> = None;
    for len in 1..=MAX_PHRASE_WORDS.min(ws.len().saturating_sub(from)) {
        let heard: String = ws[from..from + len].iter().map(|w| w.key.as_str()).collect();
        if let Some(i) = match_project(&heard, projects) {
            let score = distance(&heard, &projects[i].1);
            if best.is_none_or(|(_, _, s)| score < s) {
                best = Some((i, from + len, score));
            }
        }
    }
    best.map(|(i, end, _)| (i, end))
}

fn find_project(ws: &[Word], projects: &[(String, String)]) -> Option<(usize, usize, usize)> {
    (0..ws.len()).filter(|start| TRIGGERS.contains(&ws[*start].key.as_str())).find_map(|start| {
        best_phrase(ws, skip_articles(ws, start + 1), projects).map(|(index, end)| (index, start, end))
    })
}

const MIN_NAMED_LEN: usize = 5;

fn named_anywhere(ws: &[Word], projects: &[(String, String)]) -> Option<usize> {
    (0..ws.len()).find_map(|start| {
        (1..=MAX_PHRASE_WORDS.min(ws.len() - start)).find_map(|len| {
            let heard: String = ws[start..start + len].iter().map(|w| w.key.as_str()).collect();
            projects.iter().position(|(_, key)| key.chars().count() >= MIN_NAMED_LEN && *key == heard)
        })
    })
}

fn join(ws: &[Word]) -> String {
    ws.iter().map(|w| w.shown.as_str()).collect::<Vec<_>>().join(" ")
}

fn strip_leading(mut ws: &[Word], list: &[&str]) -> usize {
    let mut skipped = 0;
    while let Some(first) = ws.first() {
        if !list.contains(&first.key.as_str()) {
            break;
        }
        ws = &ws[1..];
        skipped += 1;
    }
    skipped
}

fn strip_trailing_filler(ws: &[Word]) -> &[Word] {
    let mut end = ws.len();
    while end > 0 && matches!(ws[end - 1].key.as_str(), "in" | "on" | "for" | "inside" | "the" | "a" | "project" | "my" | "and" | "then" | "please") {
        end -= 1;
    }
    &ws[..end]
}

fn spoken_repo(ws: &[Word]) -> String {
    let mut out = String::new();
    for w in ws {
        match w.key.as_str() {
            "slash" => out.push('/'),
            "dash" | "hyphen" => out.push('-'),
            "dot" => out.push('.'),
            "underscore" => out.push('_'),
            _ => out.push_str(&w.shown),
        }
    }
    out
}

pub fn parse(transcript: &str, project_names: &[String]) -> Intent {
    let text = clean_transcript(transcript);
    let ws = words(&text);
    let whole = ws.iter().map(|w| w.key.as_str()).collect::<Vec<_>>().join(" ");
    if STATUS_PHRASES.iter().any(|p| p.replace(' ', "") == whole.replace(' ', "")) {
        return Intent::Status;
    }
    let compact = whole.replace(' ', "");
    if CONFIRM_PHRASES.iter().any(|p| p.replace(' ', "") == compact) {
        return Intent::Confirm;
    }
    if CANCEL_PHRASES.iter().any(|p| p.replace(' ', "") == compact) {
        return Intent::Cancel;
    }
    let lead = strip_leading(&ws, &["please", "can", "could", "you"]);
    if let Some(found) = launch(&ws[lead..], &whole, project_names).or_else(|| recall(&ws[lead..], &whole, project_names)).or_else(|| explore(&ws[lead..], &whole, project_names)) {
        return found;
    }
    if ws.get(lead).is_some_and(|w| w.key == "clone") {
        let repo = spoken_repo(&ws[lead + 1..]);
        return if repo.is_empty() { Intent::Unknown { text } } else { Intent::Clone { repo } };
    }
    let projects: Vec<(String, String)> = project_names.iter().map(|n| (n.clone(), n.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase())).collect();
    if ws.get(lead).is_some_and(|w| w.key == "stop") {
        return match best_phrase(&ws, skip_articles(&ws, lead + 1), &projects) {
            Some((index, _)) => Intent::Stop { project: projects[index].0.clone() },
            None => Intent::Unknown { text },
        };
    }
    let comparing = ws.get(lead).is_some_and(|w| w.key == "compare");
    let Some((index, start, end)) = find_project(&ws, &projects) else {
        return match named_anywhere(&ws, &projects) {
            Some(index) => Intent::Run { project: projects[index].0.clone(), prompt: text },
            None => match crate::names::find_in_sentence(&text, project_names) {
                (crate::names::Match::Sure(index), _) => Intent::Run { project: project_names[index].clone(), prompt: text },
                _ => Intent::Unknown { text },
            },
        };
    };
    let project = projects[index].0.clone();
    if comparing {
        let after = &ws[end..];
        return Intent::Compare { project, prompt: join(&after[strip_leading(after, &JOINERS)..]) };
    }

    let after = &ws[end..];
    let skipped = strip_leading(after, &JOINERS);
    let after = &after[skipped..];
    if !after.is_empty() {
        return Intent::Run { project, prompt: join(after) };
    }
    let before = &ws[..start];
    let before = &before[strip_leading(before, &LEADING_FILLER)..];
    let before = strip_trailing_filler(before);
    if before.iter().all(|w| OPENERS.contains(&w.key.as_str()) || matches!(w.key.as_str(), "to" | "the" | "a" | "my" | "project")) {
        return Intent::Open { project };
    }
    Intent::Run { project, prompt: join(before) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn words_that_ask_for_a_look_at_the_screen() {
        use super::screen_request;
        assert_eq!(screen_request("Look at my screen and fix the button"), Some(true));
        assert_eq!(screen_request("can you see what I'm seeing and change it"), Some(false));
        assert_eq!(screen_request("look at this window"), Some(false));
        assert_eq!(screen_request("take a screenshot and tell me what is wrong"), Some(false));
        assert_eq!(screen_request("fix the login screen layout"), None);
        assert_eq!(screen_request("open the api project"), None);
    }

    use super::*;

    fn names() -> Vec<String> {
        ["Jharoka", "AgentPulse", "api-server", "Hello-World", "web"].iter().map(|s| s.to_string()).collect()
    }

    fn run(project: &str, prompt: &str) -> Intent {
        Intent::Run { project: project.into(), prompt: prompt.into() }
    }

    #[test]
    fn open_in_a_tool_and_show_changes_are_commands() {
        let launch = |tool: &str, project: Option<&str>| Intent::Launch { tool: tool.into(), project: project.map(String::from) };
        assert_eq!(parse("open it in VS Code", &names()), launch("vscode", None));
        assert_eq!(parse("open api server in visual studio", &names()), launch("visualstudio", Some("api-server")));
        assert_eq!(parse("open a terminal for agent pulse", &names()), launch("terminal", Some("AgentPulse")));
        assert_eq!(parse("show it in file explorer", &names()), launch("explorer", None));
        assert_eq!(parse("show me the changes you made", &names()), Intent::Recall { what: "show".into(), project: None });
        assert_eq!(parse("what changed in api server", &names()), Intent::Recall { what: "show".into(), project: Some("api-server".into()) });
        assert_eq!(parse("open the project api server", &names()), Intent::Open { project: "api-server".into() });
    }

    #[test]
    fn pointing_back_at_a_result_is_a_recall_not_a_task() {
        let none = |what: &str| Intent::Recall { what: what.into(), project: None };
        assert_eq!(parse("Open that window for me", &names()), none("window"));
        assert_eq!(parse("show me the response", &names()), none("show"));
        assert_eq!(parse("read it", &names()), none("read"));
        assert_eq!(parse("what did it say", &names()), none("read"));
        assert_eq!(parse("Show me the response from api server", &names()), Intent::Recall { what: "show".into(), project: Some("api-server".into()) });
        assert_eq!(parse("open the project api server", &names()), Intent::Open { project: "api-server".into() });
    }

    #[test]
    fn a_long_sentence_naming_a_project_loosely_still_runs_there() {
        let all: Vec<String> = ["BudgetTrackerSystem", "AgentPulse", "ExpenseTrackerSystem"].iter().map(|s| s.to_string()).collect();
        let said = "Okay so what I want you to do is to first ask Claude to open the project of Budget Tracker and add some more graphs in the dashboard";
        assert_eq!(parse(said, &all), run("BudgetTrackerSystem", said));
        assert!(matches!(parse("make the charts bigger in the tracker system", &all), Intent::Unknown { .. }));
    }

    #[test]
    fn a_task_in_a_named_project_is_run() {
        assert_eq!(parse("Ask Claude in Jharoka to fix the tray icon bug.", &names()), run("Jharoka", "fix the tray icon bug."));
        assert_eq!(parse("In AgentPulse, add a dark mode toggle", &names()), run("AgentPulse", "add a dark mode toggle"));
        assert_eq!(parse("Open the project api server and run the tests", &names()), run("api-server", "run the tests"));
    }

    #[test]
    fn the_project_may_come_last() {
        assert_eq!(parse("Ask Claude to fix the tray icon bug in Jharoka", &names()), run("Jharoka", "fix the tray icon bug"));
        assert_eq!(parse("Please add logging to the api server in the project api server", &names()), run("api-server", "add logging to the api server"));
    }

    #[test]
    fn opening_without_a_task_only_opens() {
        assert_eq!(parse("Open Jharoka", &names()), Intent::Open { project: "Jharoka".into() });
        assert_eq!(parse("open the project agent pulse", &names()), Intent::Open { project: "AgentPulse".into() });
        assert_eq!(parse("Switch to the project web", &names()), Intent::Open { project: "web".into() });
    }

    #[test]
    fn small_mishearings_still_match() {
        assert_eq!(parse("in Jaroka fix the build", &names()), run("Jharoka", "fix the build"));
        assert_eq!(parse("in agent pulse fix the build", &names()), run("AgentPulse", "fix the build"));
        assert_eq!(parse("in hello world write a readme", &names()), run("Hello-World", "write a readme"));
    }

    #[test]
    fn unrelated_names_do_not_match() {
        assert_eq!(parse("in banana fix the build", &names()), Intent::Unknown { text: "in banana fix the build".into() });
        assert!(matches!(parse("in we fix the build", &names()), Intent::Unknown { .. }));
    }

    #[test]
    fn two_equally_close_projects_are_ambiguous() {
        let two = vec!["api-one".to_string(), "api-ore".to_string()];
        assert!(matches!(parse("in apioxe fix the build", &two), Intent::Unknown { .. }));
        assert_eq!(parse("in api one fix the build", &two), run("api-one", "fix the build"));
    }

    #[test]
    fn cloning_understands_spoken_symbols() {
        assert_eq!(parse("Clone octocat slash Hello-World", &names()), Intent::Clone { repo: "octocat/Hello-World".into() });
        assert_eq!(parse("clone octocat/hello dash world", &names()), Intent::Clone { repo: "octocat/hello-world".into() });
        assert_eq!(parse("clone", &names()), Intent::Unknown { text: "clone".into() });
    }

    #[test]
    fn status_questions_are_recognised() {
        for text in ["Status.", "What's running?", "What is running right now?", "what is happening"] {
            assert_eq!(parse(text, &names()), Intent::Status, "{text}");
        }
        assert!(matches!(parse("what is the status of the web", &names()), Intent::Unknown { .. }));
    }

    #[test]
    fn a_sentence_that_names_a_project_becomes_a_task_in_it() {
        let said = "I want you to see if you are able to access AgentPulse project.";
        assert_eq!(parse(said, &names()), run("AgentPulse", said));
        let said = "can you tell me what Jharoka does";
        assert_eq!(parse(said, &names()), run("Jharoka", said));
    }

    #[test]
    fn short_names_are_not_picked_out_of_ordinary_sentences() {
        assert!(matches!(parse("the web is full of things", &names()), Intent::Unknown { .. }));
        assert!(matches!(parse("good morning everyone", &names()), Intent::Unknown { .. }));
    }

    #[test]
    fn yes_and_no_are_short_answers() {
        for text in ["Yes.", "yeah", "Go ahead", "do it", "Start", "OK"] {
            assert_eq!(parse(text, &names()), Intent::Confirm, "{text}");
        }
        for text in ["No", "Cancel.", "never mind", "Stop", "forget it"] {
            assert_eq!(parse(text, &names()), Intent::Cancel, "{text}");
        }
        assert!(matches!(parse("yes please fix the bug in Jharoka", &names()), Intent::Run { .. } | Intent::Unknown { .. }));
    }

    #[test]
    fn stopping_names_a_project() {
        assert_eq!(parse("Stop Jharoka", &names()), Intent::Stop { project: "Jharoka".into() });
        assert_eq!(parse("stop the project agent pulse", &names()), Intent::Stop { project: "AgentPulse".into() });
        assert!(matches!(parse("stop the banana", &names()), Intent::Unknown { .. }));
    }

    #[test]
    fn comparing_carries_the_task() {
        assert_eq!(parse("Compare agents in Jharoka, add a dark mode", &names()), Intent::Compare { project: "Jharoka".into(), prompt: "add a dark mode".into() });
        assert_eq!(parse("compare in web", &names()), Intent::Compare { project: "web".into(), prompt: String::new() });
        assert!(matches!(parse("compare everything", &names()), Intent::Unknown { .. }));
    }

    #[test]
    fn sound_annotations_are_removed() {
        assert_eq!(clean_transcript("[BLANK_AUDIO]"), "");
        assert_eq!(clean_transcript("(keyboard clicking) open Jharoka [music]"), "open Jharoka");
        assert_eq!(parse("[BLANK_AUDIO]", &names()), Intent::Unknown { text: String::new() });
    }

    #[test]
    fn without_projects_nothing_matches() {
        assert!(matches!(parse("in Jharoka fix it", &[]), Intent::Unknown { .. }));
    }

    #[test]
    fn edit_distance_is_standard() {
        assert_eq!(distance("kitten", "sitting"), 3);
        assert_eq!(distance("", "abc"), 3);
        assert_eq!(distance("same", "same"), 0);
    }

    #[test]
    fn questions_about_a_project_are_explored_not_run() {
        let ex = |what: &str, project: Option<&str>, query: &str| Intent::Explore { what: what.into(), project: project.map(String::from), query: query.into() };
        assert_eq!(parse("what is api server about", &names()), ex("about", Some("api-server"), ""));
        assert_eq!(parse("tell me about agent pulse", &names()), ex("about", Some("AgentPulse"), ""));
        assert_eq!(parse("what was the last commit in api server", &names()), ex("commits", Some("api-server"), ""));
        assert_eq!(parse("which branch is api server on", &names()), ex("branch", Some("api-server"), ""));
        assert_eq!(parse("where is the login file in api server", &names()), ex("find", Some("api-server"), "login"));
        assert_eq!(parse("find the settings file", &names()), ex("find", None, "settings"));
        assert!(matches!(parse("find the bug in api server", &names()), Intent::Run { .. } | Intent::Unknown { .. }));
        assert_eq!(parse("whats running", &names()), Intent::Status);
    }
}
