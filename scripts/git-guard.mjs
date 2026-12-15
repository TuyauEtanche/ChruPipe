#!/usr/bin/env node
// PreToolUse hook for Bash and PowerShell: deterministic Git/rm guard (second layer after the static permission rules).
// Reads the hook JSON from stdin. Allow = no output, exit 0 (normal permission flow continues).
// Ask/deny = hookSpecificOutput JSON on stdout, exit 0.
import { decide } from './lib/git-guard-core.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try { input = JSON.parse(raw); } catch { /* not JSON: no decision */ }
if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') process.exit(0);

const { decision, reason } = decide(input.tool_input?.command);
if (decision === 'allow') process.exit(0);
process.stdout.write(`${JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: decision,
    permissionDecisionReason: `git-guard: ${reason}`,
  },
})}\n`);
