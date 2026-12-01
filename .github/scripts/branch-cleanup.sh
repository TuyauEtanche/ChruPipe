#!/usr/bin/env bash
#
# branch-cleanup.sh
#
# Tidies up work branches (feature/*, wip-*, claude/*) on the "origin" remote.
# Run daily by .github/workflows/branch_cleanup.yml, or by hand from a clone:
#   DRY_RUN=1 .github/scripts/branch-cleanup.sh
#
#   - A branch whose work is already in main (its last commit is part of main)
#     and that has not changed for LANDED_IDLE_DAYS is deleted. Nothing is lost:
#     every commit on it is still in main.
#   - A branch that never landed and has been idle for STALE_DAYS is only
#     listed, never deleted. Someone decides what to do with it.
#
# Settings (environment): MAIN (default main), LANDED_IDLE_DAYS (2),
# STALE_DAYS (14), DRY_RUN (1 = only print), NOW (unix time, for tests).
# Writes a Markdown report to $GITHUB_STEP_SUMMARY when it is set.

set -euo pipefail

main_branch="${MAIN:-main}"
landed_days="${LANDED_IDLE_DAYS:-2}"
stale_days="${STALE_DAYS:-14}"
dry_run="${DRY_RUN:-0}"
now="${NOW:-$(date +%s)}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

git fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'

if ! git rev-parse --verify --quiet "refs/remotes/origin/$main_branch" >/dev/null; then
  echo "No origin/$main_branch; nothing to compare against." >&2
  exit 1
fi

deleted=() stale=()
while IFS=' ' read -r ref sha when; do
  name="${ref#refs/remotes/origin/}"
  case "$name" in
    feature/*|wip-*|claude/*) ;;
    *) continue ;; # main, stable, screenshots and anything else: never touched
  esac
  idle_days=$(( (now - when) / 86400 ))
  if git merge-base --is-ancestor "$sha" "refs/remotes/origin/$main_branch"; then
    if (( idle_days >= landed_days )); then
      if [[ "$dry_run" == "1" ]]; then
        echo "Would delete $name (${sha:0:7}, in $main_branch, idle ${idle_days}d)"
      else
        git push --quiet origin --delete "$name"
        echo "Deleted $name (${sha:0:7}, in $main_branch, idle ${idle_days}d)"
      fi
      deleted+=("$name (${sha:0:7})")
    fi
  elif (( idle_days >= stale_days )); then
    ahead=$(git rev-list --count "refs/remotes/origin/$main_branch..$sha")
    echo "Not landed: $name (${sha:0:7}, $ahead commit(s) not in $main_branch, idle ${idle_days}d)"
    stale+=("$name: ${sha:0:7}, $ahead commit(s) not in $main_branch, idle ${idle_days} days")
  fi
done < <(git for-each-ref --format='%(refname) %(objectname) %(committerdate:unix)' refs/remotes/origin/)

{
  echo "## Branch cleanup"
  echo
  if (( ${#deleted[@]} )); then
    [[ "$dry_run" == "1" ]] && echo "Would delete (already in $main_branch):" || echo "Deleted (already in $main_branch):"
    printf -- '- %s\n' "${deleted[@]}"
  else
    echo "Nothing to delete."
  fi
  echo
  if (( ${#stale[@]} )); then
    echo "Never landed and idle for ${stale_days}+ days (kept; decide what to do):"
    printf -- '- %s\n' "${stale[@]}"
  else
    echo "No idle unfinished branches."
  fi
} >> "$summary"
