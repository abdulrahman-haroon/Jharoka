# Jharoka

A local Windows tray app for AI coding agents. See what Claude Code, GitHub Copilot CLI and OpenAI Codex CLI are doing, what they cost, and when they need you. You can also start and talk to Claude Code, Codex and Copilot chats from it.

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo.gif" alt="Jharoka tour, sped up. Click to watch the full video." width="720"></a>
</p>

<p align="center"><em>A quick preview, sped up. <a href="docs/demo.mp4">Watch the full 45-second video</a>. It uses made-up demo data.</em></p>

**If Jharoka is useful to you, please star the repository. It helps other people find it.**

## Spend less, get better work

| Measured per chat | Cost | Input tokens | Output tokens | Checks passed |
|---|---|---|---|---|
| **Lean start** (for tasks that need no add-on tools) | **59% lower** | **50% fewer** | about the same | 9 of 9 |
| **Save tokens** (on by default) | **10% lower** | **7% fewer** | **14% fewer** | 9 of 9 |

- **One sentence in, a clear task out.** Type "add a signup page". Jharoka writes the full prompt, asks what is missing and picks the tools.
- **Your own accounts.** Claude, Codex or Copilot can write the better prompt. No extra subscription, no Jharoka server.

How this was measured, and its limits, is [below](#lower-cost-per-chat).

## What it does

- **Home worklist:** the chats that need you first, then finished work to review, running chats and earlier today. Each row shows when the agent worked and when it waited for you. Answer a request, or accept or discard an isolated copy, without leaving the page.
- **Orbit view:** one click away on Home: your projects on rings around an eye, each chat a small moon coloured by state (needs you, running, ready to review, idle). Zoom, drag, review finished chats one by one, and see related projects (a front end and its back end) linked by glowing threads. You can link projects yourself.
- **Live view:** which sessions and sub-agents are working, finished or waiting for you, with desktop notifications and a floating widget.
- **Chats:** start, continue and reply to Claude Code, Codex and GitHub Copilot CLI chats, approve or deny permission requests, pick the model and effort. While Claude works you can steer it, queue messages with files, or interrupt. A new chat can run in its own isolated git copy that you accept or discard.
- **Project references:** pick your back end or admin repo next to the message box and its path and role go into the message, for Claude, Codex, Copilot and local models. Claude reads those folders without asking; changes there still ask. The project remembers your picks.
- **Phone:** chats that Claude Code has connected to Remote Control show "Phone ready", and an idle chat can be continued on your phone.
- **Voice:** push-to-talk with local speech recognition. Ask for a task, get answers, allow or deny by voice. On an NVIDIA graphics card, an optional engine (700 MB) turns speech into text much faster.
- **Usage:** tokens, estimated cost, Claude's real 5-hour and weekly limits, and CPU and memory meters.
- **Plugins:** see, turn on or off, and add Claude Code plugins.
- **Extras:** project graph, GitHub pull requests and issues (opt in).

## Common worries with coding agents, and what Jharoka does

| The worry | What Jharoka does |
|---|---|
| **"It deleted or rewrote my work."** | **Undo** on the Timeline page puts back one file or a whole turn, including work you had not committed. A restore can itself be undone. |
| **"It said it was done, but was it?"** | Each turn shows whether the build or tests the agent ran passed or failed, and whether it edited again afterwards. |
| **"My limit ran out and I don't know why."** | A warning when turns start using far more tokens after an agent update, with the chats that used the most. |
| **"My chat disappeared."** | Search what you asked across Claude Code, Codex and Copilot, even if the agent's own list no longer shows the chat. Turn on Keep history to keep a copy after the agent deletes its own. |
| **"It might delete something outside my project."** | In chats you start in Jharoka, the approval says when a command deletes outside the project folder. If you choose Allow all, it is no longer asked: only forced pushes, paid tools and questions wait. |
| **"Replying late costs more."** | A countdown under Claude chats shows how long the chat stays cached at the low price. |
| **"Which agent is waiting for me?"** | One list, notifications and a floating widget for all your agents. |

The **Timeline** page lists every turn from all three agents: what you asked, the files changed, the tokens and cost, and the result of the checks.

### Before you turn on Undo

Undo is **off until you turn it on**, because it writes into your repository.

- **What it saves:** a hidden snapshot inside the git project, before each turn. Your branch, commits and staged files are not touched, and your files change only when you click Restore.
- **What it does not save:** ignored files, key and `.env` files, files over 10 MB, and anything outside the project. Projects without git are not covered.
- **Which chats:** chats started in Jharoka, and Claude Code and Codex chats once their hooks are connected. Copilot chats started outside Jharoka are not covered.
- **Timing:** for chats started outside Jharoka, the snapshot is taken just after you send the prompt.
- **Sharing:** snapshots are stored under `refs/jharoka`, which a normal push does not send. `git push --mirror` would send them.

Undo is a safety net, not a backup. Keep committing your work.

## A simple sentence in, a clear task out

For chats you start in Jharoka.

- **Task setup:** type “I want to revamp the app” and a page opens before anything is sent. It can rewrite your sentence into a clear prompt, explains the technical words it added, and asks what it could not guess. You edit it, send it, or send your own words.
- **Tools picked for the task:** for a Claude chat it recommends add-on tools for this request, with install counts and their token cost, and you can search the whole catalog. A ticked tool loads for that chat.
- **Set once:** your rules, your team (plan, build, test, review) and your favourite tools apply without typing them again.
- **Does it already exist?** A one-click web check before you build something.

## Lower cost per chat

For chats you start in Jharoka.

- **Save tokens** (on by default): the agent searches before it reads, keeps command output short, reuses before it writes and answers briefly after a change. Plans and explanations are not cut short.
- **Start fresh:** a long chat shows how much is re-read on every message, and can carry a short brief into a new chat, or be compacted.
- **Right size:** a small task gets a suggestion to use a cheaper model.
- **Handoff:** a brief of any chat, written on your computer without using tokens.
- **Lean start** (off by default): a new chat without MCP tools and skills, for tasks that don't need them.
- **Tools per chat:** add-on tools load only into the chat you pick them for, and their token cost is shown first.

### Measured: Lean start

Three small coding tasks, each with one follow-up, on a made-up project with Claude Sonnet, three runs each, Save tokens on in both:

| Per chat | Full start | Lean start | Change |
|---|---|---|---|
| Estimated cost, median | $0.125 | $0.051 | **59% lower** |
| Estimated cost, average | $0.132 | $0.057 | **57% lower** |
| Input tokens, median | 247K | 124K | **50% fewer** |
| Input tokens, average | 284K | 129K | **54% fewer** |
| Output tokens, median | 974 | 1,016 | about the same |
| Runs that passed their checks | 9 of 9 | 9 of 9 | same |

Most of the saving comes from new chats reusing each other's cached start. The first chat of a session was only about 10% cheaper. The test computer had several MCP connectors set up; with none, expect less. A lean chat cannot use MCP tools, skills or add-on tools. Lowering the effort level was also tried and saved nothing.

### Measured: Save tokens

Three small coding tasks, each with one follow-up, on a made-up project with Claude Sonnet, three runs each with the switch off and on. Input tokens include cached ones, which are billed at a much lower price:

| Per chat | Off | On | Change |
|---|---|---|---|
| Estimated cost, median | $0.098 | $0.089 | **10% lower** |
| Estimated cost, average | $0.107 | $0.090 | **16% lower** |
| Input tokens, median | 192K | 179K | **7% fewer** |
| Output tokens, median | 1,032 | 888 | **14% fewer** |
| Output tokens, average | 1,298 | 957 | **26% fewer** |
| Words in the agent's replies, median | 95 | 53 | **44% fewer** |
| Runs that passed their checks | 9 of 9 | 9 of 9 | same |

Asked for a plan instead of a change, the agent's plan was not shortened (two runs each, about 400 words off and 430 on).

This is a small test. Identical runs differed by up to 40% in cost, and your projects and models will give other numbers. Start fresh and the cheaper-model suggestion have not been measured. A rewritten prompt is a different matter: it usually asks for more, so it uses more tokens than the short sentence it came from.

## Get started

1. Download the installer from the [latest release](../../releases/latest) and run it. No administrator access is needed.
2. Open Jharoka and follow the setup guide.

Windows only for now. The installer is not code-signed; in-app updates are signed and verified.

## Local models

You can run chats on a model on your own computer, for example when you reach a Claude limit. Claude Code still runs the chat, and the model answers through [Ollama](https://ollama.com).

1. Install Claude Code and [Ollama](https://ollama.com/download), and keep Ollama running.
2. To store models on another drive, change "Model location" in Ollama's settings.
3. In Jharoka, open Settings > Local models and check that the safety checks pass.
4. Download a model. Jharoka also raises its context to 64K so a coding agent can use it.
5. Start a chat and pick "Local model" as the agent. Choose "No project" to just talk, with no files or commands.

Expect much weaker results than Claude and a slow first reply while the model loads. Local chats always ask before running commands. Anthropic does not support other models in Claude Code, so a Claude Code update could break this. A local model does not make a chat offline: commands you allow can still reach the internet.

## Privacy

Everything runs on your computer. There is no telemetry and no Jharoka server. Network use is limited to update checks and features you turn on. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
