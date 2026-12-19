# ADR-008: Open a project in its editor

Date: 2026-12-19

## Decision

Let the Cockpit open a known project's folder in VS Code or Visual Studio using existing local launchers. The command accepts a project name and an allow-listed editor, never a frontend-provided executable or path.

## Consequences

This opens the project, not necessarily the selected conversation. Copilot conversations remain read-only in Jharoka; no agent request is sent by opening an editor.
