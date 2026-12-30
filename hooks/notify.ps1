# AgentPulse hook for Claude Code. Registered (by Setup > Connect hooks) for: SessionStart,
# UserPromptSubmit, Notification, PermissionRequest, Stop, SessionEnd.
# Every event is appended to AgentPulse's local events file (that is how the Live board
# knows what each session is doing). If the app isn't running, Stop and Notification
# also show a Windows toast from here.
#
# PermissionRequest (only when "Approve in AgentPulse" is on AND the app is running): the
# request is handed to the app, and this script waits for the user's Allow/Deny there.
# Anything else (off, app closed, timeout, bad answer, any error) prints nothing and exits 0,
# so Claude Code shows its normal permission prompt. Nothing is ever approved by default.
#
#
# Hook input is untrusted: it is re-serialized as JSON or placed into toast text nodes,
# never executed or interpolated into XML. Keep this file ASCII (PowerShell 5.1 reads it as ANSI).

param([string]$Agent)
$codex = $Agent -eq 'codex'
$name = if ($codex) { 'Codex' } else { 'Claude' }

# A chat Jharoka started itself reports through its own connection; doing it twice made every
# permission request appear again in the widget and ring again.
if ($env:JHAROKA_TASK) { exit 0 }

$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'dev.agentpulse.app'

function Add-AgentPulseEvent([System.Collections.IDictionary]$fields) {
    if ($codex) { $fields['agent'] = 'codex' }
    $fields['ts'] = (Get-Date).ToUniversalTime().ToString('o')
    $line = $fields | ConvertTo-Json -Compress -Depth 4
    # UTF-8 without BOM, one line per event; the app reads complete lines only.
    [IO.File]::AppendAllText((Join-Path $dir 'events.jsonl'), $line + "`n", [Text.UTF8Encoding]::new($false))
}

# The window of the terminal this session runs in: the nearest parent process that has one.
# Only two numbers leave this function. Explorer means we walked past the terminal.
function Get-TerminalWindow {
    $id = $PID
    for ($i = 0; $i -lt 8; $i++) {
        $parent = (Get-CimInstance Win32_Process -Filter "ProcessId=$id" -Property ParentProcessId).ParentProcessId
        if (-not $parent) { break }
        $p = Get-Process -Id $parent -ErrorAction SilentlyContinue
        if (-not $p -or $p.ProcessName -eq 'explorer') { break }
        if ($p.MainWindowHandle -ne 0) { return @{ window = [long]$p.MainWindowHandle; pid = [int]$p.Id } }
        $id = $parent
    }
}

# The agent's own process (Claude Code): the nearest parent that is claude or node. One number leaves this function.
function Get-AgentProcessId {
    $id = $PID
    for ($i = 0; $i -lt 8; $i++) {
        $parent = (Get-CimInstance Win32_Process -Filter "ProcessId=$id" -Property ParentProcessId).ParentProcessId
        if (-not $parent) { break }
        $p = Get-Process -Id $parent -ErrorAction SilentlyContinue
        if (-not $p) { break }
        if ($p.ProcessName -in 'claude', 'node') { return [int]$p.Id }
        $id = $parent
    }
}

function Test-AgentPulseRunning { [bool](Get-Process -Name 'AgentPulse' -ErrorAction SilentlyContinue) }

try {
    [Console]::InputEncoding = [Text.Encoding]::UTF8
    $evt = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $known = 'SessionStart', 'UserPromptSubmit', 'Notification', 'PermissionRequest', 'Stop', 'SessionEnd', 'Interrupt'
    if ($evt.hook_event_name -notin $known) { exit 0 }
    $project = if ($evt.cwd) { Split-Path -Leaf $evt.cwd } else { $name }
    [void](New-Item -ItemType Directory -Force $dir)

    if ($codex -and $evt.hook_event_name -eq 'PermissionRequest') {
        $evt.hook_event_name = 'Notification'
        $evt | Add-Member -NotePropertyName message -NotePropertyValue "Wants to use $($evt.tool_name)" -Force
    }

    # Claude ends its turn while sub-agents still run and wakes itself when they finish: not done yet.
    if ($evt.hook_event_name -eq 'Stop' -and @($evt.background_tasks | Where-Object { $_.type -in 'subagent', 'workflow', 'teammate', 'cloud session' -and $_.status -in 'running', 'pending' }).Count) {
        $evt.hook_event_name = 'AgentsRunning'
    }

    if ($evt.hook_event_name -eq 'PermissionRequest') {
        $settingsFile = Join-Path $dir 'settings.json'
        if (-not (Test-Path $settingsFile) -or -not (Test-AgentPulseRunning)) { exit 0 }
        $approvals = (Get-Content $settingsFile -Raw | ConvertFrom-Json).approvals
        if (-not $approvals -or $approvals.enabled -ne $true) { exit 0 }
        $wait = [Math]::Min([Math]::Max([int]$approvals.wait_seconds, 15), 300)

        $toolInput = $evt.tool_input | ConvertTo-Json -Compress -Depth 10
        if ($toolInput.Length -gt 20000) { exit 0 }  # too big to review safely in the app; use the normal prompt

        $id = [guid]::NewGuid().ToString()
        Add-AgentPulseEvent ([ordered]@{
            event = 'PermissionRequest'; session_id = [string]$evt.session_id; project = $project
            request_id = $id; tool_name = [string]$evt.tool_name; tool_input = $toolInput; wait = $wait
        })

        $decisionFile = Join-Path $dir "decisions\$id.json"
        $deadline = (Get-Date).AddSeconds($wait)
        while ($true) {
            # Checked once more after the deadline, so a last-moment click isn't lost.
            if (Test-Path $decisionFile) {
                $d = Get-Content $decisionFile -Raw -Encoding UTF8 | ConvertFrom-Json
                Remove-Item $decisionFile -Force
                $decision = $null
                if ($d.behavior -eq 'allow') {
                    $decision = [ordered]@{ behavior = 'allow' }
                    # A question is only answered by choosing: a bare allow would answer nothing.
                    # The answers are added to Claude's own input; nothing else in it can change.
                    if ($evt.tool_name -eq 'AskUserQuestion') {
                        if ($d.answers) {
                            $evt.tool_input | Add-Member -NotePropertyName answers -NotePropertyValue $d.answers -Force
                            $decision['updatedInput'] = $evt.tool_input
                        } else { $decision = $null }
                    }
                } elseif ($d.behavior -eq 'deny') {
                    $decision = [ordered]@{ behavior = 'deny'; message = ([string]$d.message) }
                }
                if ($decision) {
                    Add-AgentPulseEvent ([ordered]@{ event = 'PermissionResolved'; session_id = [string]$evt.session_id; request_id = $id })
                    $out = [ordered]@{ hookSpecificOutput = [ordered]@{ hookEventName = 'PermissionRequest'; decision = $decision } }
                    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
                    [Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 12))
                    exit 0
                }
                break  # unknown answer: fall back to the normal prompt
            }
            if ((Get-Date) -ge $deadline) { break }
            Start-Sleep -Milliseconds 300
        }
        Add-AgentPulseEvent ([ordered]@{ event = 'PermissionTimeout'; session_id = [string]$evt.session_id; request_id = $id })
        exit 0
    }

    $fields = [ordered]@{
        event = [string]$evt.hook_event_name; session_id = [string]$evt.session_id; project = $project
        message = [string]$evt.message; notification_type = [string]$evt.notification_type
    }
    if ($evt.cwd) { $fields['cwd'] = [string]$evt.cwd }
    # Once per session: walking the process tree costs a few hundred ms.
    if ($evt.hook_event_name -eq 'SessionStart' -and -not $codex) {
        try {
            $term = Get-TerminalWindow
            if ($term) { $fields['term_window'] = $term.window; $fields['term_pid'] = $term.pid }
            $agent = Get-AgentProcessId
            if ($agent) { $fields['agent_pid'] = $agent }
        } catch { }
    }
    Add-AgentPulseEvent $fields

    if (Test-AgentPulseRunning) { exit 0 }

    switch ($evt.hook_event_name) {
        'Stop'         { $title = "$name finished: $project"; $body = 'Task complete.' }
        'Notification' { $title = "$name needs you: $project"; $body = [string]$evt.message }
        default        { exit 0 }
    }
    if ($body.Length -gt 200) { $body = $body.Substring(0, 200) + '...' }

    [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent(
        [Windows.UI.Notifications.ToastTemplateType]::ToastText02)
    $lines = $xml.GetElementsByTagName('text')
    [void]$lines.Item(0).AppendChild($xml.CreateTextNode($title))
    [void]$lines.Item(1).AppendChild($xml.CreateTextNode($body))

    # shortcut: borrows PowerShell's registered app id, so fallback toasts say "Windows PowerShell"; run the app for branded ones.
    $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show(
        [Windows.UI.Notifications.ToastNotification]::new($xml))
} catch {
    # A hook must never block or fail Claude Code; swallow and exit cleanly (no output = normal prompt).
}
exit 0
