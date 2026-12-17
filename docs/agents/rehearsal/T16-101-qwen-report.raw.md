## Report: needs-owner Label Emission in poll-core.mjs

### Answer (max 3 lines)
The `needs-owner` label is emitted when **(1)** a `handoff` or `decision-request` message targets the `owner`, or **(2)** a task fails after reaching maximum attempts (or integrity violation). The owner must manually start a session to act; Claude never starts automatically.

### Evidence (path:line or symbol, quote at most 5 lines)
**poll-core.mjs:72**
```js
if ((msg.kind === 'handoff' || msg.kind === 'decision-request') && msg.to === 'owner') 
emit({ issue: issue.number, type: 'label', label: 'needs-owner', note: `${msg.kind} from ${msg.from}; only the owner can act (Claude is never started automatically)` })
```

**poll-core.mjs:101**
```js
emit({ issue: issue.number, type: 'label', label: 'needs-owner', note: 'failed task escalated' })
```

Conditions for line 72: `msg.kind === 'handoff' || msg.kind === 'decision-request'` AND `msg.to === 'owner'`

Conditions for line 101: Task failed because `msg.attempt >= reg.limits.max_attempts` OR `res.integrity === 'violated'` (line 99-101)

### Tests/logs examined
- **scripts/tests/agents-poll.test.mjs**: Lines 116, 125, 129 verify `needs-owner` emission for handoff/decision-request
- **scripts/tests/agents-handoff.test.mjs**: Lines 90, 233 verify label-only behavior for valid handoffs and reuse requests
- **scripts/tests/agents-guards.test.mjs**: Line 366 verifies single `needs-owner` request per dedup_key

### Uncertainties
None found. Evidence covers both emission conditions and deduplication logic (line 65 in PROTOCOL.md).

### Next steps
No additional investigation needed—the conditions are clearly documented with code citations.