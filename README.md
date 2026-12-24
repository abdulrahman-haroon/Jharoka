# Jharoka

A local Windows tray app for AI coding agents. See what Claude Code, GitHub Copilot CLI and OpenAI Codex CLI are doing, what they cost, and when they need you. You can also start and talk to Claude Code and Copilot chats from it.

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo.gif" alt="Jharoka tour, sped up. Click to watch the full video." width="720"></a>
</p>

<p align="center"><em>A quick preview, sped up. <a href="docs/demo.mp4">Watch the full two-minute video</a> with calm music and captions. It uses made-up demo data.</em></p>

## What it does

- **Home worklist:** the chats that need you first, then finished work to review, running chats and earlier today. Each row shows when the agent worked and when it waited for you. Answer a request, or accept or discard an isolated copy, without leaving the page.
- **Orbit view:** one click away on Home: your projects on rings around an eye, each chat a small moon coloured by state (needs you, running, ready to review, idle). Zoom, drag, review finished chats one by one, and see related projects (a front end and its back end) linked by glowing threads. You can link projects yourself.
- **Live view:** which sessions and sub-agents are working, finished or waiting for you, with desktop notifications and a floating widget.
- **Chats:** start, continue and reply to Claude Code and GitHub Copilot CLI chats, approve or deny permission requests, pick the model and effort. While Claude works you can steer it, queue messages with files, or interrupt. A new chat can run in its own isolated git copy that you accept or discard.
- **Phone:** chats that Claude Code has connected to Remote Control show "Phone ready", and an idle chat can be continued on your phone.
- **Voice:** push-to-talk with local speech recognition. Ask for a task, get answers, allow or deny by voice.
- **Usage:** tokens, estimated cost, Claude's real 5-hour and weekly limits, and CPU and memory meters.
- **Plugins:** see, turn on or off, and add Claude Code plugins.
- **Extras:** project graph, GitHub pull requests and issues (opt in).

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
