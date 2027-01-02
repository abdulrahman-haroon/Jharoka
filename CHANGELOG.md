# Changelog

## 0.25.10

- In Handoff, the choice between the free quick brief and one written by AI is now a clear switch, with each side showing whether it uses tokens.

## 0.25.9

- Queued messages show as cards with larger pictures and the full text behind **Show more**. Many pictures stay on one row, with **+N** opening the rest.
- **Fixed:** in a chat group, a queued message's picture was squashed into a thin bar.

## 0.25.8

- Sent pictures show as small tiles; click one to open it large and step through the others.
- **Fixed:** after a restart, a pane in a chat group could show another chat, and clicking a chat could open the wrong group.

## 0.25.7

- Attach more than four pictures or ten files to a chat, subject to the existing size limits.
- Long queued and steered messages, quick replies and comparison tasks are no longer rejected or truncated by Jharoka's previous input limits.

## 0.19.0

- **Rename and pin chats:** use the icons beside a chat's title, or double-click the title. The name shows in tabs and lists, and pinned chats sort to the top of their project.
- **One tab per section:** Projects, Usage and the other sections each keep one tab that remembers the page you were on, your search and your place.
- **Widget and notification clicks** open the chat where it already is (its group or its tab) before making a new tab.
- **Fixed:** chats started inside Jharoka now play a sound and show a notification when they finish.
- **Fixed:** in a chat group, voice goes only to the chat you last clicked, which has an accent line.
- **Fixed:** a chat no longer stays scrolled up after a turn finishes.
- **Fixed:** "Improve my prompt" keeps a long request word for word and adds to it instead of replacing it with a short one.

## 0.18.0

- **Chat groups:** put several chats in one tab as a grid, from the same project or different ones. Name the group, drag chats to reorder them, double-click to maximise, and pick a grid size up to what your window fits. Each chat keeps its own reply box, permissions, changes and cost.
- **Page tabs:** pages you visit, such as GitHub or History, stay open as tabs.
- **Workspace:** search projects and chats, a + after the tabs starts a new chat, and a dot on a folded group shows that something inside is working or needs you.
- **Fixed:** "New task" tabs no longer disappear when you switch project, and there is only one empty one.
- Clicking a project in the list now opens or folds it instead of starting a chat.
- The Changes view no longer lists the comparison with your main branch.
- The widget's usage, CPU and memory bars are coloured by how full they are.

## 0.16.0

- **Timeline:** every turn from all three agents with files changed, cost and the result of the checks the agent ran, plus search across them. **Chat** opens the chat itself.
- **Undo** (off by default): per-file or whole-turn restore from hidden git snapshots.
- **Usage jump warning** after an agent version update, and a **prompt cache countdown** under in-app Claude chats.
- **Approvals** say when a command deletes outside the project folder.
- **Simpler sidebar:** seven places instead of twenty. Home has Worklist, Orbit, Live and Review; related pages are tabs under Projects, Timeline, Usage and Settings; Ctrl+K finds every page.
- **One Workspace:** a Chat and Code switch, with your open chats as tabs in both. On Code, the project is picked (and pinned) from a list above the files, with the chat on the right.
- **Shorter first run:** four steps, with voice and spoken replies offered at the end. Empty Home, Code and Timeline pages say what to do next.
- **Keyboard shortcuts** have their own Settings section; the sidebar is either full or icons only.
- **Chat details** tabs are named after their chat.
- **Fixed:** the selected row in the sidebar and on Home had no highlight.

## 0.15.0

- **Git from the app:** commit, pull, fetch, push, switch and create branches, and open pull requests under the account that matches the repository. Commits leave out files that may hold secrets.
- **Cherry-pick:** in History, show another branch, tick the commits and copy them into yours. A conflict changes nothing.
- **Back and forward:** mouse side buttons, or Alt+Left and Alt+Right, move between pages and chats.
- **Code page** opens on the file tree, and plays videos, sounds and PDFs. File paths and pictures named in a chat are clickable.
- **Tabs:** the row holds open chats only; Worklist, Orbit and New task sit in the title bar.
- **Task setup** also opens for follow-ups and continued chats.
- **Fixed:** agents stopped reporting if Jharoka's data folder was recreated; the hook script is now written at every start.
- **Allow all** now also covers deleting inside the project. It still asks for deletes outside the project, forced pushes and questions.

## 0.14.1

- **Permissions:** choose Ask each time or Allow all under the message box; your choice applies to new chats you start on screen. Deleting, forced pushes and questions still wait for you.
- **Fixed:** "Allow all in this chat" no longer greys out the buttons on a request it cannot cover, and says why that one still needs your click.
- **Fixed:** Stop no longer reports an error when the chat had already ended.
- **Images:** changed and new pictures now show in the Changes view of the Code page.
- **Voice typing:** talking while a chat's message box is open only types your words there; the floating voice card stays away.
- **Right-click a file or folder** on the Code page to show it in File Explorer or copy its path.
- **Fixed:** opening a project folder in File Explorer passes a plain path.
- **Tidier chat:** a centred error card, clearer Handoff and Plugins buttons, and the large-chat notice appears only after the agent has finished.

## 0.14.0

- **Task setup:** before a new chat, a page can turn a short request into a clear prompt (using Claude, Codex or Copilot), recommend add-on tools with their token cost, check whether the idea already exists, and apply your saved rules and team.
- **Studio:** set your rules, team and favourite tools once.
- **Lower cost:** a Save tokens switch (on by default), a long-chat bar with Start fresh and Compact, Handoff from any chat, and a suggestion to use a cheaper model for small tasks.
- **Workflow packs:** quality checks that run after each turn.
- **Code page:** read the project's files, changes and history.
- **Workspace:** pinnable page tabs, open and running chats in the project tree, background tasks, and drafts kept per chat.
- **Tabs:** open tabs wrap onto more rows instead of scrolling out of sight.
- **Star reminder:** after three days, a one-time bar asks for a GitHub star. Say no thanks and it is gone.
- **Meters:** green, amber from 50% and red from 80%.
- **Fixed:** the model menu is no longer cut off in narrow columns, Codex and Copilot rewrites work, and slow history loading at startup is shorter.

## 0.13.0

- **A new layout:** an IDE-style workspace with tabs, search, resizable panels, a new icon and an off-white light theme.
- **Codex chats:** start and follow Codex chats, see its plan usage, and pick model and effort for new chats.

## 0.12.0

- **A calmer Home:** Home now opens as a worklist: chats that need you, work ready to review, running chats and earlier today. A small strip on each row shows when the agent worked and when it waited for you, and the panel on the right lets you allow, deny, answer, accept or discard. The orbit is still there: use the Worklist / Orbit switch at the top.
- **Start from Home:** Pick a project and Claude or Copilot, describe the task and press Start. Files you attach go with it.
- **Sidebar:** Every page and your five most relevant projects are always in view. On narrow windows it folds into the menu (Ctrl+K).
- **Quieter colours:** A neutral palette in light and dark across the whole app.

## 0.11.0

- **A new Home:** Your projects sit on rings around the eye, and each chat is a small moon around its project: amber needs you, blue is running, green is finished and waiting for your review, grey is idle. Zoom with the wheel, drag to move, and a quiet-projects list holds the rest. A review panel goes through finished chats one at a time.
- **Linked projects:** Projects of one product (for example `Shop_FE` and `Shop_BE`) are found by name and drawn side by side with glowing threads. Hover one to light up its family, right-click to link any two projects yourself. A quick hover card shows its chats, context size and links without getting in the way.
- **Isolated copies:** Start a new chat in its own git worktree, then accept it into your branch or discard it. Nothing is merged unless the project is clean.
- **Copilot chats:** Start, continue and answer GitHub Copilot CLI conversations inside Jharoka. Permissions go through the same safe policy as Claude chats.
- **Steer, Queue and Interrupt:** While Claude works, send a message that joins the same task, queue up to five messages (with their files) for afterwards, or interrupt without closing the chat.
- **Phone ready:** Chats that Claude Code has connected to Remote Control show a "Phone ready" badge. Continue on phone reopens an idle chat in a terminal with Remote Control on, so you can pick it up in the Claude app.
- **Real Claude usage:** The 5-hour and weekly bars come from Claude Code's own usage report (no tokens spent, your login is never read), with a refresh button. CPU and memory meters sit in the top bar and the floating window.
- **Cheaper chats:** An optional lean start trims the fixed start-up context of a new chat by about half.
- **Cockpit:** Chats open at the bottom with jump buttons, colours show which agent each chat belongs to, a refresh button reloads the list, long-chat warnings are a compact card, and `/compact` is understood (including when you compact elsewhere). The Files tab is a tree, and there is a Plugins tab.
- **Home shortcuts:** Pick up to eight pages as buttons on Home. Settings were reorganised, with a Projects tab to hide projects you don't want to see.
- **Tidier app shell:** The version sits in the top bar with a badge when an update is ready, Add or clone is pinned to the top of the project list, and the tray icon is now the same logo as the taskbar with a small status lamp.

## 0.10.1

- **Open in an editor:** The Cockpit detects supported installed editors and opens the selected project in one of them. Copilot conversations remain read-only in Jharoka.
- **Chat dictation:** Words spoken in an open Cockpit composer stay in that conversation alongside its attachments instead of going to the floating voice card.
- **Existing voice chats:** Follow-ups in an open voice chat continue the same conversation, even when it is large.
- **Copilot sessions:** Sessions with an unknown location are labeled "another app" rather than "terminal."

## 0.10.0

- **Project groups:** Projects are sorted by the GitHub account in their git remote (your SSH profile names, such as personal and work). Home and the Cockpit list can show one group at a time, and Settings has a Project groups tab to rename groups and move projects.
- **A voice card that stays open:** It never closes by itself. It has a message box for pasted text, files with previews, a Speak button and a New session button. Spoken words are added to the box while it has text.
- **Chat mode:** Pick a project under "Chat with" and everything you say or type goes word for word to that project's Claude chat. "Also read" adds more project folders to the same chat. Claude's finished reply appears on the card.
- **Pictures, screenshots and files:** Attach pictures (paste or choose), PDF, Word and text files to a spoken task. Say "look at my screen" and a screenshot is attached, always confirmed first.
- **Long dictation:** No limit on how long a spoken or typed task can be. The live words keep the whole dictation, and Edit moves the heard words into the message box.
- **Fewer interruptions:** A chat started inside Jharoka no longer reports each permission request a second time to the floating window, Allow all no longer stops for words inside a script, and clicking a notification opens the chat in the app.
- **Cheaper spoken tasks:** A spoken task starts a new chat instead of resuming a conversation over 200K tokens.
- **Orbit and Cockpit:** Projects used in the last day show when they were used, and the rest are ordered by how long they have been idle. A running chat on Home opens in the Cockpit chat.
- **Changes tab:** All files by default with wrapped lines, a file tree, and file names that stay visible while you scroll.
- **Fixes:** A project can be added again after its old folder moved, and Settings lists the folders that no longer exist.

## 0.9.0

- **Voice assistant:** Every spoken sentence now goes through Claude first (or Copilot or Codex, your choice in Settings > Voice). It answers, asks you back, and routes to actions. After a question the microphone reopens for your answer.
- **You decide when it ends:** Recording stops only on the Done button or the talk key. The card shows your words live while you speak.
- **Fewer permission interruptions:** "Allow all" per chat (destructive commands still ask), speech stops when you close the card, a volume slider, and one spoken "needs your OK" a minute at most.
- **Open any program by voice**, with a confirmation.
- **Chats:** Chats left "waiting" after a restart now clear, chats running in a terminal or VS Code show a live "Working" note, and terminal sessions explain why Allow and Deny are not possible.
- **First-run setup:** A step-by-step wizard with illustrations, a pinned "finish setup" bar, and a voice guide. It opens by itself only while something required is missing.
- **Plugins:** See your Claude Code plugins from the top bar or any chat, turn them on or off, and add more from marketplaces on your computer.
- **Models and effort:** Pickers show real versions (such as 5.5) and an effort level (Low to Max) that applies when a chat starts.
- **Context:** Chats show both used and left, so the numbers match VS Code.

## 0.8.0

- **Usage limits:** When Claude Code stops on its 5-hour or weekly limit, Jharoka now says so: the session shows the real reset time, the plan bar reads 100%, and you get an alert when the limit resets, with a Continue button to pick up where it stopped.
- **Review:** A new screen that walks through finished sessions one at a time, with the agent's last message and a read-only git diff. Keys: J/K to move, C to mark checked, O to open.
- **Compare:** Give one task to two or three agents, each in its own git worktree, then compare what they changed, spent and how long they took, and keep the best one.
- **Report:** Hours, requests and spend per project for any period, with an optional hourly rate, CSV download and print or save as PDF.
- **Context meter:** Sessions show how full the model's context is, with a hint to start fresh from a summary when it gets high.
- **Keyboard shortcuts:** Settings now lists every shortcut and whether each could be registered.
- **Calmer design:** The floating widget uses flat rows and one status dot, the session page has a stat strip and inline rename and notes, and graph lines now show in the light theme.
- **New project:** Add limits and must-haves, preview the exact prompt your agent receives, and see where the agent waits for your approval.

## 0.7.1

- **Floating widget:** Show or hide plan usage in widget options; plan tiles no longer have a separate collapse control.

## 0.7.0

- **Jharoka:** AgentPulse has a new name and redesigned dashboard, navigation, Live view, and floating widget. Existing installs and settings remain compatible.
- **Home and insights:** See current agent activity, recent sessions, usage charts, and GitHub activity at a glance.
- **GitHub activity:** Opt in to review pull requests and issues from detected repositories, filter by account, and preview pull request changes on request.
- **Copilot credits:** See locally reported per-session AI credits and their dollar equivalent in the app and widget. Incomplete credit data is labelled.
- **Projects and blueprints:** Start a project with a guided brief, map existing projects, and explore interactive architecture diagrams, stack details, and decisions.
- **Sessions:** View history and summaries, resume or branch Claude sessions, and start fresh from a summary. Terminal sessions can be stopped from the main window.
- **Plan usage:** See more compact limit meters and calibrated Claude estimates when reported limits are unavailable.

## 0.4.1

- **Floating widget:** working, needs-you and not-yet-checked finished sessions now stand out clearly.

## 0.4.0

- **Organize sessions:** pin, rename, tag, add notes and archive, for every agent.
- **Read and search conversations** inside the app.
- **Handoff:** turn a session into a short brief to paste into another agent.
- **Projects page:** every agent's work grouped by project.
- **Graph view** of projects, sessions and sub-agents, in the app and the widget.
- **Waiting for you:** a filter on Live.
- **Floating widget:** drag to resize; it grows as sessions arrive and lists every busy one. Rows show project, model and where the session runs.
- **Keep history** (off by default): saved copies of conversations that outlast the agents' own logs.

## 0.3.5

- **Fixed: a working Claude Code session could show as Done.** When a session was resumed, Claude Code reported "session started" right after your prompt, and AgentPulse took that as "waiting for you".
- **Fixed: your own Claude Code status line could show blank values** after connecting AgentPulse. On computers whose console uses UTF-8 (or without Git Bash), the input passed to it started with an invisible byte-order mark it couldn't read.

## 0.3.3

- **Claude Code plan limits.** See how much of your 5-hour and weekly limits you've used (and your spend limit, if your plan has one), with the reset time, in the widget and on the Live page. The numbers are Claude Code's own, read from its status line (Pro and Max plans). Existing installs: click **Repair connection…** in Settings once; your own status line keeps working.
- **Copilot AI credits.** Pick your Copilot plan in Settings to see an estimate of this month's AI credits used, counted from this computer's Copilot CLI logs.

## 0.3.1

- **Click a Claude Code session to open its chat.** In the widget (and the dashboard's *Open in VS Code*), Claude Code sessions that live in VS Code now open the conversation itself, not just the project. Terminal sessions (Copilot CLI, Codex, Claude Code CLI) still open their project in VS Code.
- **Richer phone notifications.** With *Include details* on, ntfy messages now say which session, what you asked (or the agent's question), how long it worked, the cost so far and the model. Generic messages now name the right app (Copilot and Codex alerts no longer say "Claude"). *Send a test notification* shows an example of exactly what you'll get.
- **Easier to scan widget.** Each agent's sessions sit in their own tinted card (orange Claude Code, violet Copilot, silver Codex), and running or waiting sessions are highlighted.

## 0.3.0

AgentPulse now watches more than Claude Code, shows sub-agents, and has a calmer, redesigned look.

**New**
- **GitHub Copilot CLI and OpenAI Codex CLI.** Their sessions appear next to Claude Code's, read from their local logs. Nothing to set up. Copilot sessions get a *Needs you* alert when they wait for a permission. Codex shows your real 5-hour and weekly plan usage.
- **Sub-agents.** See the helpers each session started, what they were asked to do, whether they run in the background, and when they finish.
- **Alert sound.** A quiet, soft chime with every alert: two notes falling when a task finishes, rising when an agent needs you. Each one can be turned off, and the widget has a mute bell.
- **"Not checked yet" badge.** When a task finishes, AgentPulse's taskbar button shows a green badge with the count (like a chat app), the tray icon gets a green dot, and the widget shows "1 new", until you look: open the dashboard, click the session, pick it back up, or click the pill.
- **Floating widget, rebuilt.** Sessions grouped by agent with each agent's spend today, approvals you can answer right there, running sub-agents, plan usage, and a collapsed mode. It sizes itself to its content and remembers where you put it. Click a session to jump to its project in VS Code.
- **Open in VS Code** for any session, including Copilot and Codex.
- **New look and logo.** Redesigned pages, a status-colored tray icon, per-agent cost in Insights and an agent filter in Sessions.

**Fixed**
- *Start with Windows* could point at a developer build that opens blank. Turn it off and on once in Settings to fix an existing entry.
- A session could show its sub-agent's model instead of its own, and Quick reply could continue on that model.
- App notifications were silent.
- Empty "Untitled session" cards for Claude Code windows that were opened and closed without a prompt.

Copilot's and Codex's log formats aren't documented by their makers. Copilot support was checked against real sessions; Codex support follows the community-documented format and hasn't been tested on a real install yet. Please [open an issue](../../issues/new/choose) if something looks off.

## 0.2.0

First public build: Live board, session browser, Insights, History, floating widget, approvals from the app, Quick reply, phone notifications (ntfy), signed in-app updates.
