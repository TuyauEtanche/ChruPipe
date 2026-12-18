# Decision records

One file per meaningful decision: `NNNN-short-slug.md` (next free number; never reuse). Copy `TEMPLATE.md`. A meaningful decision changes direction, scope, authority, security posture, architecture or cost, or would surprise a new reader if they did not know it. Routine implementation choices stay in PRs.

- Link to the canonical issue or PR; do not copy them.
- Records are append-only. A reversal is a new record with `Supersedes: NNNN`; the old file gets one line at the top: `Superseded by NNNN`. Nothing else in it changes.
- Only the owner approves a decision. An agent may draft one with status **Proposed**; it becomes **Approved** only with a citation of the owner's approval (chat date, or issue/PR comment link).
- Index: `docs/agents/README.md`.
