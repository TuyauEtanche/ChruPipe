#!/usr/bin/env bash
#
# Tests for branch-cleanup.sh against a throwaway local "origin".
# Run: .github/scripts/branch-cleanup.test.sh

set -euo pipefail
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/branch-cleanup.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid

day=86400
now=$(( 1700000000 + 100 * day ))
commit() { # commit <days ago> <message>
  GIT_COMMITTER_DATE="@$(( now - $1 * day )) +0000" GIT_AUTHOR_DATE="@$(( now - $1 * day )) +0000" \
    git commit -q --allow-empty -m "$2"
}

git init -q --bare "$tmp/origin.git"
git clone -q "$tmp/origin.git" "$tmp/work" 2>/dev/null
cd "$tmp/work"
git checkout -q -b main
commit 30 base
git push -q origin main main:stable main:screenshots

# Landed long ago: deleted
git checkout -q -b wip-old-landed; commit 10 a; git push -q origin wip-old-landed
git checkout -q main; git merge -q --ff-only wip-old-landed
# Landed but touched recently: kept for now
git checkout -q -b feature/fresh-landed; commit 1 b; git push -q origin feature/fresh-landed
git checkout -q main; git merge -q --ff-only feature/fresh-landed; git push -q origin main
# Landed claude/* branch, idle: deleted
git push -q origin HEAD~1:refs/heads/claude/done
# Never landed, idle 20 days: listed, kept
git checkout -q -b wip-abandoned main~2; commit 20 c; git push -q origin wip-abandoned
# Never landed, active: kept, not listed
git checkout -q -b feature/active main; commit 0 d; git push -q origin feature/active
# Other names are never touched, even when landed and idle
git push -q origin main~2:refs/heads/old-dev

fail() { echo "FAIL: $*" >&2; exit 1; }
branches() { git ls-remote --heads origin | sed 's#.*refs/heads/##' | sort | tr '\n' ' '; }

# Dry run changes nothing
before="$(branches)"
NOW=$now DRY_RUN=1 GITHUB_STEP_SUMMARY="$tmp/dry.md" "$script" > "$tmp/dry.out"
[[ "$(branches)" == "$before" ]] || fail "dry run deleted something"
grep -q "Would delete wip-old-landed" "$tmp/dry.out" || fail "dry run did not report wip-old-landed"

NOW=$now GITHUB_STEP_SUMMARY="$tmp/summary.md" "$script" > "$tmp/run.out"
after="$(branches)"
expected="feature/active feature/fresh-landed main old-dev screenshots stable wip-abandoned "
[[ "$after" == "$expected" ]] || fail "branches left: '$after', expected '$expected'"
grep -q "wip-abandoned: .*1 commit(s) not in main, idle 20 days" "$tmp/summary.md" || fail "stale branch not reported"
grep -q "claude/done" "$tmp/summary.md" || fail "deleted claude/done not in summary"
if grep -q "feature/active" "$tmp/summary.md"; then fail "active branch reported"; fi

echo "branch-cleanup tests passed"
