#!/usr/bin/env bash
#
# chrupipe-autoupdate.sh
#
# Pulls new commits for the checked-out branch and rebuilds the containers.
# Run by the chrupipe-autoupdate systemd timer (see install-autoupdate.sh),
# or by hand: ./deploy/chrupipe-autoupdate.sh [--force]
#
# Safety:
#   - Skips the run if the working tree has uncommitted changes.
#   - Only fast-forwards (never merges or overwrites local commits).
#   - Builds the new images before replacing containers, so a failed build
#     leaves the running version untouched. A failed build is retried on the
#     next run, and logged to the journal (journalctl -u chrupipe-autoupdate).
#
# Everything is inside main() so bash reads the whole script before running
# it; that matters because `git pull` can replace this very file.

main() {
  set -euo pipefail

  local repo_dir
  repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  cd "$repo_dir"

  # One run at a time
  exec 9>"$repo_dir/.git/chrupipe-autoupdate.lock"
  if ! flock -n 9; then
    echo "Another update is already running; skipping."
    return 0
  fi

  local state_file="$repo_dir/.git/chrupipe-deployed-commit"
  local force=false
  [[ "${1:-}" == "--force" ]] && force=true

  local compose=(docker compose)
  if ! docker compose version >/dev/null 2>&1; then compose=(docker-compose); fi

  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "Uncommitted changes in $repo_dir; skipping update. Commit or stash them first."
    return 0
  fi

  # Follow the branch's own upstream (e.g. fork/my-changes), not a fixed
  # "origin": the deploy branch may live on a different remote.
  local branch upstream remote remote_branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if ! upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null)"; then
    echo "Branch $branch has no upstream; set one with: git branch -u <remote>/$branch"
    return 1
  fi
  remote="$(git config "branch.$branch.remote")"
  remote_branch="$(git config "branch.$branch.merge")"
  git fetch --quiet "$remote" "${remote_branch#refs/heads/}"

  if [[ "$(git rev-parse HEAD)" != "$(git rev-parse "$upstream")" ]]; then
    echo "New commits on $upstream:"
    git --no-pager log --oneline "HEAD..$upstream"
    git merge --ff-only --quiet "$upstream" || {
      echo "Local branch has diverged from $upstream; not updating. Resolve it by hand."
      return 1
    }
  fi

  local head deployed=""
  head="$(git rev-parse HEAD)"
  [[ -f "$state_file" ]] && deployed="$(cat "$state_file")"

  if [[ "$head" == "$deployed" && "$force" == false ]]; then
    return 0 # already running this commit
  fi

  echo "Building $(git --no-pager log -1 --format='%h %s')"
  if ! "${compose[@]}" build; then
    echo "Build failed; the previous version keeps running. Will retry on the next run."
    return 1
  fi
  "${compose[@]}" up -d --remove-orphans
  echo "$head" > "$state_file"
  docker image prune -f >/dev/null 2>&1 || true
  echo "Deployed $(git rev-parse --short HEAD)."
}

main "$@"
exit $?
