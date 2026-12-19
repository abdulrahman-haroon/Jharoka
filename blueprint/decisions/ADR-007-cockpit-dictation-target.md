# ADR-007: Bind cockpit dictation to its composer

Date: 2026-12-19

## Decision

Capture the active cockpit composer's identity when recording starts. Return the transcription to that composer only, without interpreting it as an assistant command or delivering it to the separate voice card. Sending remains an explicit action and includes the attachments already in that composer.

## Consequences

Switching conversations during a recording cannot send the words to the newly selected conversation. Voice-card drafts and attachments remain separate from cockpit drafts and attachments.
