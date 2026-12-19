# Jharoka

A local Windows tray app for AI coding agents. See what Claude Code, GitHub Copilot CLI and OpenAI Codex CLI are doing, what they cost, and when they need you. You can also start and talk to Claude Code chats from it.

<video src="docs/demo.mp4" poster="docs/demo-poster.jpg" controls width="100%"></video>

*A two-minute tour of Jharoka, with calm music and captions ([watch it here](docs/demo.mp4) if the player does not load). The video uses made-up demo data.*

## What it does

- **Live view:** which sessions and sub-agents are working, finished or waiting for you, with desktop notifications.
- **Chats:** start, continue and reply to Claude Code chats, approve or deny permission requests, pick the model and effort.
- **Voice:** push-to-talk with local speech recognition. Ask for a task, get answers, allow or deny by voice.
- **Usage:** tokens, estimated cost and plan limits.
- **Plugins:** see, turn on or off, and add Claude Code plugins.
- **Extras:** floating widget (Ctrl+Shift+Alt+P), project graph, GitHub pull requests and issues (opt in).

## Get started

1. Download the installer from the [latest release](../../releases/latest) and run it. No administrator access is needed.
2. Open Jharoka and follow the setup guide.

Windows only for now. The installer is not code-signed; in-app updates are signed and verified.

## Privacy

Everything runs on your computer. There is no telemetry and no Jharoka server. Network use is limited to update checks and features you turn on. See [SECURITY.md](SECURITY.md).

## Development

Needs Node.js 20+ and Rust stable (MSVC) on Windows.

```powershell
npm install
npm run tauri dev
npm test
```

See [ROADMAP.md](ROADMAP.md) and [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
