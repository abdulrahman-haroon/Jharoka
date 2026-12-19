# Stack

| Tool | Version | Why | Source | Date |
|---|---|---|---|---|
| Tauri | 2 | small native shell, deny-by-default commands, see ADR-001 | https://v2.tauri.app | 2026-12-04 |
| Rust | stable (2024 edition) | log parsing and process control in one memory-safe backend | https://www.rust-lang.org | 2026-12-04 |
| React | 19 | dashboard UI | https://react.dev | 2026-12-04 |
| TypeScript | 7 | typed command bindings | https://www.typescriptlang.org | 2026-12-04 |
| Vite | 8 | frontend build | https://vite.dev | 2026-12-04 |
| jiff | 1 | time zones and calendar days, replaced chrono | https://docs.rs/jiff | 2026-12-04 |
| GitHub CLI | 2 | optional read-only GitHub activity and on-demand PR previews | https://cli.github.com | 2026-12-05 |
| serde | 1 | typed local session usage, including optional Copilot credits | https://serde.rs | 2026-12-05 |
| SVG | browser | local dashboard charts and interactive architecture diagrams, without a chart library | https://developer.mozilla.org/en-US/docs/Web/SVG | 2026-12-05 |

Voice dictation uses the existing local speech engine and typed Tauri commands; cockpit composer identity stays in memory and is not sent to an AI service.
Cockpit editor selection reuses local launchers and, on Windows, resolves supported Start Menu shortcuts using a fixed PowerShell script through main-window-only typed Tauri commands.
