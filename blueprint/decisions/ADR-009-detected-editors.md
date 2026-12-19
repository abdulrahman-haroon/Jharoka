# ADR-009: Discover supported editors locally

Date: 2026-12-19

## Decision

Replace fixed editor buttons with an on-demand list of available supported editors. Reuse VS Code and Visual Studio discovery and find Cursor, Windsurf, Rider, and IntelliJ IDEA by fixed executable names on PATH or recognized Start Menu shortcuts on Windows. The backend checks the shortcut target's expected executable name, requires an existing absolute target, and excludes shortcuts with fixed arguments. Editor IDs are re-resolved before launch; the frontend never supplies an executable path.

## Consequences

The menu can show multiple installed versions and does not send an agent request. Portable installations and shortcuts with extra arguments may not appear. Opening a project does not guarantee that its selected conversation opens.
