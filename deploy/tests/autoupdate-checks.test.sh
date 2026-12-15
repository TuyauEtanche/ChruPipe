#!/usr/bin/env bash
#
# Tests check_result() in deploy/chrupipe-autoupdate.sh: the rule that only
# commits whose GitHub checks all passed get deployed. The webhook only
# starts the update sooner; this rule is what keeps broken builds out.
# Run: deploy/tests/autoupdate-checks.test.sh

set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Load only the function, not main()
eval "$(sed -n '/^check_result() {/,/^}/p' "$here/../chrupipe-autoupdate.sh")"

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
expect() { # expect <wanted> <description> <json reply or "-" for no network>
  rm -f "$tmp/reply"
  [[ "$3" == "-" ]] || printf '%s' "$3" > "$tmp/reply"
  local got
  got="$(check_result https://github.com/TuyauEtanche/ChruPipe.git abc123)"
  if [[ "$got" == "$1" ]]; then echo "ok   $2"; else echo "FAIL $2: wanted $1, got $got"; fails=$((fails + 1)); fi
}
run() { printf '{"status": "%s", "conclusion": %s}' "$1" "$2"; }

expect passed "all checks succeeded" \
  "{\"total_count\": 3, \"check_runs\": [$(run completed '"success"'), $(run completed '"success"'), $(run completed '"skipped"')]}"
expect failed "one check failed" \
  "{\"total_count\": 2, \"check_runs\": [$(run completed '"success"'), $(run completed '"failure"')]}"
expect failed "a cancelled check counts as failed" \
  "{\"total_count\": 1, \"check_runs\": [$(run completed '"cancelled"')]}"
expect pending "one check still running (e.g. screenshots)" \
  "{\"total_count\": 2, \"check_runs\": [$(run completed '"success"'), $(run in_progress null)]}"
expect pending "checks queued" \
  "{\"total_count\": 1, \"check_runs\": [$(run queued null)]}"
expect passed "a finished run whose status GitHub left at in_progress" \
  "{\"total_count\": 2, \"check_runs\": [$(run completed '"success"'), $(run in_progress '"success"')]}"
expect failed "a failed run whose status GitHub left at in_progress" \
  "{\"total_count\": 2, \"check_runs\": [$(run completed '"success"'), $(run in_progress '"failure"')]}"
expect pending "a stale status on one run doesn't hide another that is still running" \
  "{\"total_count\": 3, \"check_runs\": [$(run in_progress '"success"'), $(run completed '"success"'), $(run queued null)]}"
expect none "no checks started yet" '{"total_count": 0, "check_runs": []}'
expect unreachable "GitHub can't be reached" -

grep -q 'repos/TuyauEtanche/ChruPipe/commits/abc123/check-runs' "$tmp/args" \
  && echo "ok   asks GitHub about the right repo and commit" \
  || { echo "FAIL wrong URL: $(cat "$tmp/args")"; fails=$((fails + 1)); }

got="$(check_result /srv/some/local/repo abc123)"
[[ "$got" == passed ]] && echo "ok   a copy not on GitHub isn't held back" \
  || { echo "FAIL local repo: $got"; fails=$((fails + 1)); }

if (( fails )); then echo "$fails failed"; exit 1; fi
echo "All passed"
