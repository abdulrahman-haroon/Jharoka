# Architecture

Jharoka watches agent logs and hook events on this computer and shows them in a tray app. Network use is limited to updates, opt-in phone push and opt-in GitHub activity.

```mermaid
flowchart LR
subgraph agents[Agents]
claude[Claude Code]
codex[Codex CLI]
copilot[Copilot CLI]
end
hooks[Hook scripts]
logs[(Agent logs)]
events[(events.jsonl)]
subgraph app[Jharoka]
rust[Rust backend]
ui[React dashboard]
home[Home overview]
snapshot[GitHub activity overview]
widget[Floating widget]
end
github[GitHub Releases]:::external
githubapi[GitHub API]:::external
ntfy[ntfy server]:::external
claude --> hooks
hooks -->|append| events
claude --> logs
codex --> logs
copilot --> logs
logs -->|read only| rust
events --> rust
rust -->|typed commands| ui
ui -->|local dashboard data| home
ui -->|opt-in GitHub data| snapshot
rust --> widget
rust -->|updates| github
rust -->|opt-in activity and requested PR snippets| githubapi
rust -->|opt-in push| ntfy
```

## Rules that shape the design
- Only the Rust backend reads agent logs; the UI gets typed command results.
- Hooks talk to the app through a file, never a port.
- Only `hooks.rs` writes outside the app data folder, and only on a user click.
- GitHub uses the existing CLI sign-in; bounded PR snippets are fetched on request and displayed only in the main window.
- Copilot session credits flow from local usage records through the existing dashboard and session-history commands to the main window and widget; missing values are not treated as zero.
- Home, History and Insights reuse the opt-in GitHub result for locally detected repositories. Account and repository filters affect only GitHub PR/issue activity, not local agent usage.
- Project architecture diagrams use the existing blueprint data with local zoom, pan and component selection; interaction does not read additional project files or use the network.
- Cockpit dictation is bound to the composer open when recording starts. Its transcript goes only to that composer, leaving its attachments and explicit Send action intact; the separate voice card handles its own messages.
- Chat attachments have no fixed item count; the backend validates formats and retains byte limits for memory safety. Reopened chats retrieve pictures subject to the same aggregate budget.
- Queued and steered chat messages and comparison tasks do not impose an arbitrary character cap; provider limits still apply.
- Cockpit's editor menu discovers supported local editors on request. It sends a known project name and a discovered editor ID to Rust, which rechecks the installation and opens the project without sending an agent message; executable paths never reach the frontend.
