#!/usr/bin/env bash
#
# chrupipe-autoupdate.sh
#
# Pulls new commits for the checked-out branch and rebuilds the containers.
# Run by the chrupipe-autoupdate systemd timer (see install-autoupdate.sh),
# or by hand: ./deploy/chrupipe-autoupdate.sh [--force]
#
# Safety:
#   - Only deploys a commit once its GitHub Actions checks (the build and the
#     unit tests) have passed. Failed or still-running commits are skipped
#     until a commit passes. Override with --force or CHRUPIPE_SKIP_CHECKS=1.
#   - Skips the run if the working tree has uncommitted changes.
#   - Only fast-forwards (never merges or overwrites local commits).
#   - Backs up data/ (the database) to backups/ before switching to a new
#     commit, keeping the newest 10. deploy/chrupipe-rollback.sh goes back to
#     the previous commit and its backup.
#   - Builds the new images before replacing containers, so a failed build
#     leaves the running version untouched. A failed build is retried on the
#     next run, and logged to the journal (journalctl -u chrupipe-autoupdate).
#
# Everything is inside main() so bash reads the whole script before running
# it; that matters because `git pull` can replace this very file.

# Prints "passed", "failed", "pending", "none" or "unreachable" for the
# GitHub check runs (Actions) on commit $2 of the GitHub repo at remote URL $1.
check_result() {
  local url="$1" sha="$2" slug body
  slug="$(sed -E 's#^(https://|git@)github\.com[:/]##; s#\.git$##' <<<"$url")"
  if [[ "$slug" == "$url" ]]; then echo "passed"; return; fi # not on GitHub: nothing to check
  body="$(curl -fsS --max-time 20 -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$slug/commits/$sha/check-runs?per_page=100" 2>/dev/null)" \
    || { echo "unreachable"; return; }
  local total statuses conclusions
  total="$(grep -oE '"total_count": *[0-9]+' <<<"$body" | grep -oE '[0-9]+$' | head -1)"
  if [[ -z "$total" || "$total" == "0" ]]; then echo "none"; return; fi
  statuses="$(grep -oE '"status": *"[a-z_]+"' <<<"$body" | sed -E 's/.*"([a-z_]+)"$/\1/')"
  conclusions="$(grep -oE '"conclusion": *("[a-z_]+"|null)' <<<"$body" | sed -E 's/.*: *"?([a-z_]+)"?$/\1/')"
  # One status and one conclusion per check run, in the same order. If the counts
  # differ, the reply isn't understood: wait rather than deploy.
  if [[ "$(wc -l <<<"$statuses")" != "$(wc -l <<<"$conclusions")" ]]; then echo "pending"; return; fi
  # A run is finished when its status is "completed" OR it already has a
  # conclusion: GitHub sometimes leaves a finished run's status at in_progress.
  local pairs
  pairs="$(paste -d ' ' <(printf '%s\n' "$statuses") <(printf '%s\n' "$conclusions"))"
  if awk '$1 != "completed" && $2 == "null" { found = 1 } END { exit !found }' <<<"$pairs"; then
    echo "pending"; return
  fi
  if grep -qvxE 'success|skipped|neutral' <<<"$conclusions"; then echo "failed"; return; fi
  echo "passed"
}

# Copies data/ into backups/$2 using the freshly built backend image (the files
# in data/ belong to the container's root user). The backend is stopped first
# so the SQLite database is copied in a consistent state.
backup_data() {
  local repo_dir="$1" name="$2"; shift 2
  local compose=("$@")
  mkdir -p "$repo_dir/backups"
  "${compose[@]}" stop backend >/dev/null 2>&1 || true
  "${compose[@]}" run --rm --no-deps -T -v "$repo_dir/backups:/backups" \
    --entrypoint tar backend czf "/backups/$name" -C /app/data . || return 1
  # Keep the newest 10 backups
  ls -1t "$repo_dir"/backups/data-*.tar.gz 2>/dev/null | tail -n +11 | xargs -r rm -f
}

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

  # Follow the branch's own upstream (e.g. origin/main), not a fixed
  # "origin": the deploy branch may live on a different remote.
  local branch upstream remote remote_branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [[ "$branch" == "HEAD" ]]; then
    # chrupipe-rollback.sh pins an older commit; stay there until undone
    local from="the deploy branch"
    [[ -f "$repo_dir/.git/chrupipe-pinned-from" ]] && from="$(cat "$repo_dir/.git/chrupipe-pinned-from")"
    echo "Pinned to $(git rev-parse --short HEAD) by a rollback; auto-update is paused."
    echo "Resume with: git switch $from"
    return 0
  fi
  if ! upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null)"; then
    echo "Branch $branch has no upstream; set one with: git branch -u <remote>/$branch"
    return 1
  fi
  remote="$(git config "branch.$branch.remote")"
  remote_branch="$(git config "branch.$branch.merge")"
  git fetch --quiet "$remote" "${remote_branch#refs/heads/}"

  local target deployed=""
  target="$(git rev-parse "$upstream")"
  [[ -f "$state_file" ]] && deployed="$(cat "$state_file")"

  # Rebuild at least once a week even without new commits, so security
  # updates to the base images (Java, nginx, Alpine/Debian packages) arrive.
  local stamp="$repo_dir/.git/chrupipe-last-build" refresh=false
  if [[ "$target" == "$deployed" && "$force" == false ]]; then
    if [[ ! -f "$stamp" ]]; then
      touch "$stamp" # first run with this feature: start the clock
      return 0
    fi
    if (( $(date +%s) - $(stat -c %Y "$stamp") < 7 * 86400 )); then
      return 0 # already running this commit, rebuilt recently
    fi
    refresh=true
  fi

  # Only deploy commits whose tests passed on GitHub (Actions "Build check").
  # Skipped with --force or CHRUPIPE_SKIP_CHECKS=1.
  if [[ "$force" == false && "$refresh" == false && "${CHRUPIPE_SKIP_CHECKS:-0}" != "1" ]]; then
    local verdict
    verdict="$(check_result "$(git remote get-url "$remote")" "$target")"
    case "$verdict" in
      passed) ;;
      failed)
        echo "Tests failed on GitHub for $(git --no-pager log -1 --format='%h %s' "$target"); not deploying it."
        echo "The current version keeps running. A fixed commit will deploy once its tests pass."
        return 0 ;;
      *)
        # Still running, not started yet, or GitHub unreachable: try next time
        echo "Waiting for GitHub checks on ${target:0:7} ($verdict)."
        return 0 ;;
    esac
  fi

  if [[ "$(git rev-parse HEAD)" != "$target" ]]; then
    echo "New commits on $upstream:"
    git --no-pager log --oneline "HEAD..$target"
    git merge --ff-only --quiet "$target" || {
      echo "Local branch has diverged from $upstream; not updating. Resolve it by hand."
      return 1
    }
  fi
  local head="$target"

  # --pull: always start from the newest base images
  local build_args=(build --pull)
  if [[ "$refresh" == true ]]; then
    echo "Weekly rebuild of $(git rev-parse --short HEAD) for security updates"
    build_args+=(--no-cache) # also re-run the OS package updates inside the images
  else
    echo "Building $(git --no-pager log -1 --format='%h %s')"
  fi
  # The app shows this commit next to its version number
  export GIT_SHA
  GIT_SHA="$(git rev-parse --short HEAD)"
  if ! "${compose[@]}" "${build_args[@]}"; then
    echo "Build failed; the previous version keeps running. Will retry on the next run."
    return 1
  fi
  # New commit: back up the data first, so a bad release can be undone
  local backup=""
  if [[ "$refresh" == false && -n "$deployed" && "$deployed" != "$head" && -d "$repo_dir/data" ]]; then
    backup="data-$(date +%Y%m%d-%H%M%S)-${deployed:0:7}.tar.gz"
    echo "Backing up data to backups/$backup"
    if ! backup_data "$repo_dir" "$backup" "${compose[@]}"; then
      echo "Backup failed; not deploying. The previous version is being restarted."
      "${compose[@]}" start backend || true
      return 1
    fi
  fi
  "${compose[@]}" up -d --remove-orphans
  if [[ -n "$backup" ]]; then
    echo "$deployed" > "$repo_dir/.git/chrupipe-previous-commit"
    echo "$backup" > "$repo_dir/.git/chrupipe-previous-backup"
  fi
  echo "$head" > "$state_file"
  touch "$stamp"
  docker image prune -f >/dev/null 2>&1 || true
  echo "Deployed $(git rev-parse --short HEAD)."
}

main "$@"
exit $?
