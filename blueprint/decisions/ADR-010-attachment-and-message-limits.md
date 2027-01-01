# ADR-010: Avoid arbitrary chat input counts

Date: 2027-01-01

## Decision

Do not impose a fixed number of attachments or pictures. Keep format validation and the existing per-image and aggregate byte budgets to bound local processing. Reopened chat pictures use an aggregate budget instead of a fixed count. Remove the 20,000-character limit on queued and steered messages and quick replies, and preserve complete comparison tasks.

## Consequences

Providers and models may impose their own limits, including on request size, image dimensions and image count. Anthropic documents a higher image limit for its API, but this does not establish the limits of every Claude Code backend or other vendor. See https://platform.claude.com/docs/en/build-with-claude/vision.
