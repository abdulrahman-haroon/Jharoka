# Jharoka

See your AI coding agents, sessions, and usage in one place. Jharoka runs locally as a Windows tray app for Claude Code, GitHub Copilot CLI, and OpenAI Codex CLI.

<video src="docs/demo.mp4" poster="docs/screenshots/home.png" controls width="100%"></video>

*A 75-second tour with voice-over ([docs/demo.mp4](docs/demo.mp4)) if the player does not load.*

*The video and all screenshots use fictional data. No real sessions or GitHub accounts are shown.*

## Features

- **Live monitoring:** See which sessions and sub-agents are working, finished, or need attention. Get desktop notifications and optional sound alerts.
- **Sessions and projects:** Search and organize sessions, read conversations, create handoff briefs, and explore work by project or in an interactive graph.
- **Usage insights:** See tokens, estimated API costs, usage trends, and plan limits. Copilot sessions also show locally reported AI credits.
- **Floating widget:** Keep agent status and session controls visible while you work; show or hide plan usage in widget options. Toggle the widget with **Ctrl+Shift+Alt+P**.
- **GitHub activity:** Opt in to view pull requests and issues for detected local repositories, filter by account or repository, and preview pull request changes on request.
- **Claude Code actions:** Optionally approve or deny permission requests, resume sessions, and send quick replies. Jharoka never auto-approves requests.

| Live sessions | Session browser |
|---|---|
| ![Live sessions and plan usage](docs/screenshots/live.png) | ![Searchable session browser](docs/screenshots/sessions.png) |
| **Insights** | **GitHub activity** |
| ![Usage insights and GitHub activity](docs/screenshots/insights.png) | ![GitHub pull request activity](docs/screenshots/github.png) |
| **Project graph** | **Floating widget** |
| ![Interactive graph of projects, sessions, and sub-agents](docs/screenshots/graph.png) | ![Floating widget with agent sessions and plan usage](docs/screenshots/widget.png) |

## Get started

1. Download `AgentPulse_<version>_x64-setup.exe` from the [latest release](../../releases/latest) and install it. No administrator access is required.
2. Open Jharoka. Codex and Copilot sessions appear after you have used their respective agents.
3. For Claude Code, open **Settings → Agents → Connect hooks** and start a new session. Jharoka backs up your Claude settings and preserves your other hooks and status line.
4. Optionally enable startup, GitHub activity, phone notifications, or approvals in Settings.

Closing the window hides Jharoka to the tray; use **Quit** in the tray menu to exit.

> **Compatibility:** Windows only for now. Jharoka was formerly named AgentPulse; the installer and data folder retain the old name for compatibility. The installer is not currently code-signed; in-app updates are signed and verified.

## Supported agents

| Agent | Data source | Notes |
|---|---|---|
| Claude Code | Local logs, optional hooks and status line | Hooks provide precise live states and optional approvals. Resume and quick reply are Claude-only. |
| GitHub Copilot CLI | Local session logs, including Visual Studio Copilot CLI sessions | Displays reported session AI credits and an estimated monthly plan total. |
| OpenAI Codex CLI | Local session logs | Live status, estimated API cost, and reported plan usage. Codex support has been tested with synthetic logs, not a real installation. |

**Cost and limits:** Claude and Codex dollar amounts are estimates at API rates, not necessarily subscription charges. Copilot credits are shown separately; their USD equivalent is a value, not necessarily an extra charge. Copilot credit totals can be unavailable or partial when logs do not report all usage. Plan limits are labelled when estimated.

## Privacy and security

- Agent logs are read locally. Conversation text is read when you open, search, or hand off a session; **Keep history** is off by default.
- There is no telemetry or Jharoka server. Update checks use GitHub Releases. Phone notifications and GitHub activity are optional and off by default.
- GitHub activity uses existing GitHub CLI sign-ins for repositories detected from your local projects. PR snippets are fetched only when you request a preview and are not saved by Jharoka. Local usage statistics do not come from GitHub accounts.
- Phone notifications are generic by default. Including session details or the end of an agent's reply requires separate opt-in.
- Connecting or disconnecting Claude hooks changes `~/.claude/settings.json` only with your action and creates a backup. Approval requests fail back to Claude's normal prompt if unanswered.
- The app exposes no network listener, and the UI has no direct filesystem, shell, or network access.

See [SECURITY.md](SECURITY.md) for security details and vulnerability reporting.

## Development

Requires Node.js 20+, Rust stable with the MSVC toolchain, and Visual Studio C++ Build Tools on Windows.

```powershell
npm install
npm run tauri dev
npm run build
npm test
powershell -File hooks\test-notify.ps1
powershell -File hooks\test-statusline.ps1
```

`scripts\demo-logs.mjs` generates fictional agent logs. Pointing the app at those logs alone does **not** isolate hook events, Visual Studio sessions, settings, or GitHub data; use an isolated environment before capturing screenshots.

See [ROADMAP.md](ROADMAP.md) for planned work and [CHANGELOG.md](CHANGELOG.md) for releases.

## License

[MIT](LICENSE)
