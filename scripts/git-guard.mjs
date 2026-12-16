#!/usr/bin/env node
// PreToolUse hook for Bash, PowerShell, Edit, Write, MultiEdit and NotebookEdit: deterministic Git/gh/path guard
// (second layer after the static permission rules). Reads the hook JSON from stdin.
// No output + exit 0 = no opinion (normal permission flow). Otherwise hookSpecificOutput JSON on stdout, exit 0:
// permissionDecision 'deny' | 'ask' | 'allow' (allow only for routine operations the rules fully understand).
// Any internal error becomes 'ask', never a silent allow.
import { decide } from './lib/git-guard-core.mjs';
import { editDecision } from './lib/edit-guard-core.mjs';
import { makeContext } from './lib/git-state.mjs';

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try { input = JSON.parse(raw); } catch { /* not JSON: no decision */ }
const tool = input.tool_name;
if (!SHELL_TOOLS.has(tool) && !EDIT_TOOLS.has(tool)) process.exit(0);

let verdict;
try {
  const ctx = makeContext({ cwd: input.cwd || process.cwd(), sessionId: input.session_id ?? null });
  verdict = SHELL_TOOLS.has(tool) ? decide(input.tool_input?.command, ctx) : editDecision(tool, input.tool_input ?? {}, ctx);
} catch (e) {
  verdict = { decision: 'ask', reason: `guard error (${String(e?.message ?? e).slice(0, 120)}); needs the owner's OK` };
}
if (verdict.decision === 'allow' && !verdict.explicit) process.exit(0);
process.stdout.write(`${JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: verdict.decision,
    permissionDecisionReason: `git-guard: ${verdict.reason || 'routine operation'}`,
  },
})}\n`);
