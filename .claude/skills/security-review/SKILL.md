---
name: security-review
description: Security review of a ChruPipe change touching auth, profiles, user data, client-supplied URLs, YouTube extraction, deploy, or secrets. Use before handing off such work; prefer Opus.
---
# Security review

Scope and boundaries come from `docs/agents/SECURITY.md`. Check the diff (`git diff origin/main...HEAD`) against:
- Every authenticated route is scoped to the profile `user_id`; profile deletion removes dependents.
- Client-supplied URLs are address-checked before any fetch (SSRF).
- No stream URLs, tokens, cookies or credentials persisted, logged, or committed (D11). No secrets in tracked files; `.env` and `settings.local.json` stay ignored.
- YouTube access goes through the gate; refusals typed, never matched by message text.
- Database changes additive only; no data-destroying migration.
- Deploy, CI workflows, webhook and branch settings unchanged without the owner's OK.
- Input validation, path handling (traversal), and error messages that leak internals.

Report findings by severity with `path:line`, a concrete exploit scenario and the missing test. Model: Opus performs the primary analysis for security-sensitive reviews and for fixes to security-sensitive code. The `reviewer` agent is pinned to Sonnet; it may add a supplementary independent pass but never replaces the Opus review. For routine changes Sonnet `reviewer` stays the normal independent reviewer.
