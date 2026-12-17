#!/usr/bin/env bash
#
# Tests the deploy gate in deploy/chrupipe-autoupdate.sh: check_result() (only
# commits whose required GitHub checks all passed get deployed), the
# verdict-to-action rule and the --force / CHRUPIPE_SKIP_CHECKS=1 bypass. The
# webhook only starts the update sooner; this rule is what keeps broken builds
# out. Also checks the workflow triggers and job names the gate depends on.
# Run: deploy/tests/autoupdate-checks.test.sh

set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Load only the gate functions, not main()
script="$here/../chrupipe-autoupdate.sh"
for fn in check_result deploy_gate_action checks_required; do
  eval "$(sed -n "/^$fn() {/,/^}/p" "$script")"
done

# A fake curl that answers with $tmp/reply, or fails if it doesn't exist
mkdir "$tmp/bin"
cat > "$tmp/bin/curl" <<EOF
#!/usr/bin/env bash
echo "\$*" > "$tmp/args"
[[ -f "$tmp/reply" ]] || exit 7
cat "$tmp/reply"
EOF
chmod +x "$tmp/bin/curl"
PATH="$tmp/bin:$PATH"

fails=0
fail() { echo "FAIL $1"; fails=$((fails + 1)); }
expect() { # expect <wanted> <description> <json reply or "-" for no network>
  rm -f "$tmp/reply"
  [[ "$3" == "-" ]] || printf '%s' "$3" > "$tmp/reply"
  local got
  got="$(check_result https://github.com/TuyauEtanche/ChruPipe.git abc123)"
  if [[ "$got" == "$1" ]]; then echo "ok   $2"; else fail "$2: wanted $1, got $got"; fi
}
# run <name> <status> <conclusion: JSON> [app id, default GitHub Actions] [started_at] [head_sha]
T0=2026-01-01T10:00:00Z; T1=2026-01-01T11:00:00Z
run() { printf '{"name": "%s", "status": "%s", "conclusion": %s, "head_sha": "%s", "started_at": "%s", "app": {"id": %s, "slug": "x"}}' \
  "$1" "$2" "$3" "${6:-abc123}" "${5:-$T0}" "${4:-15368}"; }
ok() { run "$1" completed '"success"' "${2:-15368}" "${3:-$T0}"; }
reply() { # reply <runs...>: a check-runs reply listing the given runs
  local list="" r
  for r in "$@"; do list+="${list:+, }$r"; done
  printf '{"total_count": %s, "check_runs": [%s]}' "$#" "$list"
}
REQUIRED=("$(ok scripts)" "$(ok backend)" "$(ok frontend)")

expect passed "all three required checks succeeded" "$(reply "${REQUIRED[@]}")"
expect passed "plus unrelated successful and skipped checks" \
  "$(reply "${REQUIRED[@]}" "$(ok screenshots)" "$(ok publish)" "$(run 'PR size' completed '"skipped"')")"
expect passed "the same check from a push and a pull_request run, all green" \
  "$(reply "${REQUIRED[@]}" "${REQUIRED[@]}")"
expect passed "a finished required run whose status GitHub left at in_progress" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend in_progress '"success"')")"
expect passed "the one run per check that filter=latest leaves after a same-suite rerun" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok frontend)")"

# Missing: never passes
expect none "no checks started yet" '{"total_count": 0, "check_runs": []}'
expect none "only unrelated workflows ran (Screenshots, publish)" \
  "$(reply "$(ok screenshots)" "$(ok publish)")"
expect none "two of the three required checks present" "$(reply "$(ok scripts)" "$(ok backend)")"
expect none "frontend missing, rest of the commit green" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok screenshots)")"
expect none "a required name from another app does not count" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok frontend 99999)")"
expect none "a required name without an app does not count" \
  "$(reply "$(ok scripts)" "$(ok backend)" '{"name": "frontend", "status": "completed", "conclusion": "success", "head_sha": "abc123"}')"
expect none "a similar name is not the required name" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok 'frontend ')" "$(ok frontend2)")"

# Failed
expect failed "one required check failed" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend completed '"failure"')")"
expect failed "a cancelled required check" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend completed '"cancelled"')")"
expect failed "a timed-out required check" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend completed '"timed_out"')")"
expect failed "a skipped required check is not a passed one" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend completed '"skipped"')")"
expect failed "a neutral required check is not a passed one" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend completed '"neutral"')")"
expect failed "an unknown required conclusion" \
  "$(reply "${REQUIRED[@]:0:2}" "$(run frontend completed '"???"')")"
expect failed "a failed run of a duplicate (push ok, pull_request failed)" \
  "$(reply "${REQUIRED[@]}" "$(run backend completed '"failure"')")"
expect failed "a failed run whose status GitHub left at in_progress" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots in_progress '"failure"')")"
expect failed "an unrelated failed check still holds the deploy back" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots completed '"failure"')")"
expect failed "an unrelated cancelled check still holds the deploy back" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots completed '"cancelled"')")"
expect failed "a completed run with no conclusion" \
  "$(reply "${REQUIRED[@]:0:2}" "$(run frontend completed null)")"

# Unfinished
expect pending "one required check still running" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(run frontend in_progress null)")"
expect pending "required checks queued" \
  "$(reply "$(run scripts queued null)" "$(run backend queued null)" "$(run frontend queued null)")"
expect pending "a duplicate of a required check still running" \
  "$(reply "${REQUIRED[@]}" "$(run scripts in_progress null)")"
expect pending "an unrelated check still running (e.g. screenshots)" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots in_progress null)")"
expect pending "a stale status on one run doesn't hide another that is still running" \
  "$(reply "$(run scripts in_progress '"success"')" "$(ok backend)" "$(run frontend queued null)")"

# Several runs of one required check: the newest decides, ties and unknowns fail closed
expect passed "an old failed pull_request run, then a green push run" \
  "$(reply "$(run scripts completed '"failure"' 15368 $T0)" "$(ok scripts 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect passed "an old failed run, then a green rerun (a later run of the same job)" \
  "$(reply "$(ok scripts)" "$(run backend completed '"failure"' 15368 $T0)" "$(ok backend 15368 $T1)" "$(ok frontend)")"
expect passed "an old cancelled run, then a green manual dispatch" \
  "$(reply "${REQUIRED[@]:0:2}" "$(run frontend completed '"cancelled"' 15368 $T0)" "$(ok frontend 15368 $T1)")"
expect failed "a green run, then a newer failed run" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok frontend 15368 $T0)" "$(run frontend completed '"failure"' 15368 $T1)")"
expect failed "failed and green runs that started together" \
  "$(reply "${REQUIRED[@]}" "$(run scripts completed '"failure"' 15368 $T0)")"
expect failed "failed and green runs, one without a start time" \
  "$(reply "$(ok scripts)" "$(ok backend)" "$(ok frontend)" '{"name": "frontend", "status": "completed", "conclusion": "failure", "head_sha": "abc123", "app": {"id": 15368}}')"
expect failed "failed and green runs, start time not a string" \
  "$(reply "${REQUIRED[@]}" '{"name": "scripts", "status": "completed", "conclusion": "failure", "head_sha": "abc123", "started_at": 5, "app": {"id": 15368}}')"
expect pending "an old green run, but a newer run is still going" \
  "$(reply "${REQUIRED[@]}" "$(run scripts queued null 15368 $T1)")"
expect pending "a green run, then an older run that never finished" \
  "$(reply "${REQUIRED[@]}" "$(run frontend in_progress null 15368 $T0)")"
expect failed "an unrelated failed run is not superseded by a later unrelated green run" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots completed '"failure"' 15368 $T0)" "$(ok screenshots 15368 $T1)")"

# Older run vs newer success: only an older run that is still unfinished (no
# conclusion yet) holds the deploy back; any older conclusion is superseded
expect pending "older in_progress with no conclusion, newer success" \
  "$(reply "$(run scripts in_progress null 15368 $T0)" "$(ok scripts 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect pending "older queued with no conclusion, newer success" \
  "$(reply "$(run scripts queued null 15368 $T0)" "$(ok scripts 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect passed "older in_progress with a stale success conclusion, newer success" \
  "$(reply "$(run scripts in_progress '"success"' 15368 $T0)" "$(ok scripts 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect failed "older stale success, newer stale failure (both status in_progress): newest decides" \
  "$(reply "$(run scripts in_progress '"success"' 15368 $T0)" "$(run scripts in_progress '"failure"' 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect passed "older failed, newer success" \
  "$(reply "$(run scripts completed '"failure"' 15368 $T0)" "$(ok scripts 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect failed "older success, newer failed" \
  "$(reply "$(ok scripts 15368 $T0)" "$(run scripts completed '"failure"' 15368 $T1)" "$(ok backend)" "$(ok frontend)")"
expect failed "identical started_at, one success one failed" \
  "$(reply "$(ok scripts 15368 $T0)" "$(run scripts completed '"failure"' 15368 $T0)" "$(ok backend)" "$(ok frontend)")"
expect passed "identical started_at, both success" \
  "$(reply "$(ok scripts 15368 $T0)" "$(ok scripts 15368 $T0)" "$(ok backend)" "$(ok frontend)")"
expect pending "identical started_at, one success one unfinished" \
  "$(reply "$(ok scripts 15368 $T0)" "$(run scripts in_progress null 15368 $T0)" "$(ok backend)" "$(ok frontend)")"

# The reply must be about the commit asked for
expect pending "a run of another commit" \
  "$(reply "${REQUIRED[@]}" "$(run screenshots completed '"success"' 15368 $T0 def456)")"
expect pending "all runs belong to another commit" \
  "$(reply "$(run scripts completed '"success"' 15368 $T0 def456)" "$(run backend completed '"success"' 15368 $T0 def456)" "$(run frontend completed '"success"' 15368 $T0 def456)")"
expect pending "a run without head_sha" \
  "$(reply "$(ok scripts)" "$(ok backend)" '{"name": "frontend", "status": "completed", "conclusion": "success", "app": {"id": 15368}}')"
expect passed "head_sha in another letter case" \
  "$(reply "$(run scripts completed '"success"' 15368 $T0 ABC123)" "$(ok backend)" "$(ok frontend)")"
expect pending "fewer runs than total_count (truncated page)" \
  "{\"total_count\": 4, \"check_runs\": [$(ok scripts), $(ok backend), $(ok frontend)]}"
expect pending "more runs than total_count" \
  "{\"total_count\": 2, \"check_runs\": [$(ok scripts), $(ok backend), $(ok frontend)]}"
expect pending "total_count 0 but runs listed" \
  "{\"total_count\": 0, \"check_runs\": [$(ok scripts), $(ok backend), $(ok frontend)]}"
expect pending "a complete green set cut off by the page limit" \
  "{\"total_count\": 101, \"check_runs\": [$(ok scripts), $(ok backend), $(ok frontend)]}"
expect pending "check_runs is an object" '{"total_count": 1, "check_runs": {"name": "scripts"}}'
expect pending "reply is a JSON list" '[]'
expect pending "reply is null" 'null'

# Replies we don't understand, or can't see all of: wait, never pass
expect pending "not JSON" 'rate limit exceeded'
expect pending "empty reply" ''
expect pending "no check_runs list" '{"total_count": 3}'
expect pending "total_count is not a number" '{"total_count": "3", "check_runs": []}'
expect pending "a run that is not an object" '{"total_count": 1, "check_runs": ["scripts"]}'
expect pending "more runs than the reply holds" \
  "{\"total_count\": 120, \"check_runs\": [$(ok scripts), $(ok backend), $(ok frontend)]}"
expect unreachable "GitHub can't be reached" -

grep -q 'repos/TuyauEtanche/ChruPipe/commits/abc123/check-runs' "$tmp/args" \
  && echo "ok   asks GitHub about the right repo and commit" \
  || fail "wrong URL: $(cat "$tmp/args")"
grep -q 'filter=latest' "$tmp/args" \
  && echo "ok   asks only for the latest run of each check (reruns replace failures)" \
  || fail "URL lacks filter=latest: $(cat "$tmp/args")"

got="$(check_result /srv/some/local/repo abc123)"
[[ "$got" == passed ]] && echo "ok   a copy not on GitHub isn't held back" \
  || fail "local repo: $got"

# Without python3 the reply can't be judged: never pass
printf '%s' "$(reply "${REQUIRED[@]}")" > "$tmp/reply"
got="$(command() { [[ "${2:-}" == python3 ]] && return 1; builtin command "$@"; }
       check_result https://github.com/TuyauEtanche/ChruPipe.git abc123)"
[[ "$got" == unreachable ]] && echo "ok   no python3: unreachable, not passed" \
  || fail "no python3: $got"

# Verdict -> action: only "passed" deploys
act() { # act <wanted> <verdict>
  local got; got="$(deploy_gate_action "$2")"
  if [[ "$got" == "$1" ]]; then echo "ok   verdict '$2' -> $1"; else fail "verdict '$2': wanted $1, got $got"; fi
}
act deploy passed
act blocked failed
act wait pending
act wait none
act wait unreachable
act wait ""
act wait "PASSED"
act wait "passed "
act wait "something new"
got="$(deploy_gate_action)"
[[ "$got" == wait ]] && echo "ok   no verdict -> wait" || fail "no verdict: $got"

# Bypasses: --force, the weekly rebuild, CHRUPIPE_SKIP_CHECKS=1
gate() { # gate <wanted: required|skipped> <description> <force> <refresh> [skip env]
  local got=skipped
  CHRUPIPE_SKIP_CHECKS="${5:-}" checks_required "$3" "$4" && got=required
  if [[ "$got" == "$1" ]]; then echo "ok   $2"; else fail "$2: wanted $1, got $got"; fi
}
gate required "normal run checks the commit" false false
gate required "CHRUPIPE_SKIP_CHECKS=0 still checks" false false 0
gate required "CHRUPIPE_SKIP_CHECKS= (empty) still checks" false false ""
gate skipped "--force skips the checks" true false
gate skipped "the weekly rebuild of the running commit skips them" false true
gate skipped "CHRUPIPE_SKIP_CHECKS=1 skips them" false false 1
unset CHRUPIPE_SKIP_CHECKS
checks_required && echo "ok   no arguments: checks required" || fail "no arguments must require the checks"

# main() must use the gate, and nothing else, to decide
grep -q 'checks_required "\$force" "\$refresh"' "$script" \
  && grep -q 'deploy_gate_action "\$verdict"' "$script" \
  && echo "ok   main() uses checks_required and deploy_gate_action" \
  || fail "main() no longer goes through the gate functions"

# The workflow the gate depends on: triggers, and job names = required names
wf="$here/../../.github/workflows/build_check.yml"
trigger_branches() { # trigger_branches <pull_request|push>: its "branches:" line
  awk -v t="  $1:" '$0 == t { f = 1; next } f && /^  [a-z_]+:/ { exit } f && /branches:/ { print; exit }' "$wf"
}
for ev in pull_request push; do
  line="$(trigger_branches "$ev")"
  for b in main stable; do
    re="[[, ]${b}[],]"
    [[ "$line" =~ $re ]] && echo "ok   build_check.yml runs on $ev to $b" \
      || fail "build_check.yml has no $ev trigger for $b: $line"
  done
done
jobs="$(awk '/^jobs:/ { f = 1; next } f && /^[^ #]/ { exit } f && /^  [a-z_-]+:[[:space:]]*$/ { gsub(/[ :]/, ""); print }' "$wf" | sort | tr '\n' ' ')"
wanted="$(grep -oE '"scripts backend frontend"' "$script" | tr -d '"' | tr ' ' '\n' | sort | tr '\n' ' ')"
[[ -n "$wanted" && "$jobs" == "$wanted" ]] && echo "ok   workflow jobs ($jobs) are the checks the gate requires" \
  || fail "workflow jobs '$jobs' differ from the gate's required checks '$wanted'"

if (( fails )); then echo "$fails failed"; exit 1; fi
echo "All passed"
