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
#     unit tests: scripts, backend and frontend) have all passed. Failed,
#     still-running or never-checked commits are skipped until a commit
#     passes. Override with --force or CHRUPIPE_SKIP_CHECKS=1.
#   - Skips the run if the working tree has uncommitted changes.
#   - Only fast-forwards (never merges or overwrites local commits).
#   - Backs up data/ (the database) to backups/ before switching to a new
#     commit, keeping the newest 10. deploy/chrupipe-rollback.sh goes back to
#     the previous commit and its backup. The archive video cache
#     (data/archive-hls) and the podcast show list (data/podcast-directory)
#     are left out: the app rebuilds them.
#   - Builds the new images before replacing containers, so a failed build
#     leaves the running version untouched. A failed build is retried on the
#     next run, and logged to the journal (journalctl -u chrupipe-autoupdate).
#
# Everything is inside main() so bash reads the whole script before running
# it; that matters because `git pull` can replace this very file.

# Prints "passed", "failed", "pending", "none" or "unreachable" for the
# GitHub check runs (Actions) on commit $2 of the GitHub repo at remote URL $1.
#
# "passed" needs ALL of the checks below to have succeeded, as runs of
# GitHub Actions itself (app id 15368); same-named runs from any other app, and
# every other workflow (Screenshots, PR size label ...), can never stand in for
# them. A required check with no run at all gives "none", so a commit that was
# never checked is never deployed. They are the job names in build_check.yml
# (tests/autoupdate-checks.test.sh keeps the two in step) and the required
# status checks of the main and stable rulesets.
#
# One required check can have several runs on a commit: a rerun, or the same
# job from two workflow runs (push, pull_request, a manual dispatch). The
# newest one (latest started_at) decides, so a flaky failure that was later
# rerun or re-dispatched green doesn't block the commit for good. Runs that
# started at the same moment must ALL have succeeded, as must all of them if a
# start time is missing. A run that is still unfinished always holds the deploy
# back. filter=latest is only a courtesy to keep the reply small: nothing here
# depends on what it drops.
#
# Never trusted, so "pending": a reply that isn't the expected shape, one that
# lists fewer or more runs than its total_count (e.g. over the 100 per page),
# or any run whose head_sha is not the commit asked about. On top of the
# above, as before, any other failed or unfinished check run on the commit
# (not one of the required names) still holds the deploy back.
check_result() {
  local url="$1" sha="$2" slug body py verdict
  slug="$(sed -E 's#^(https://|git@)github\.com[:/]##; s#\.git$##' <<<"$url")"
  if [[ "$slug" == "$url" ]]; then echo "passed"; return; fi # not on GitHub: nothing to check
  body="$(curl -fsS --max-time 20 -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$slug/commits/$sha/check-runs?per_page=100&filter=latest" 2>/dev/null)" \
    || { echo "unreachable"; return; }
  command -v python3 >/dev/null 2>&1 || { echo "unreachable"; return; }
  read -r -d '' py <<'PY' || true
import json, sys
required, app_id, sha = sys.argv[1].split(), int(sys.argv[2]), sys.argv[3].lower()
try:
    data = json.load(sys.stdin)
    total, runs = data["total_count"], data["check_runs"]
    if type(total) is not int or not isinstance(runs, list):
        raise ValueError
    if not all(isinstance(r, dict) for r in runs):
        raise ValueError
except Exception:
    print("pending")  # a reply we don't understand: wait rather than deploy
    sys.exit(0)
if total == 0 and not runs:
    print("none")
    sys.exit(0)
if len(runs) != total:
    print("pending")  # truncated or inconsistent reply: can't judge the commit
    sys.exit(0)
if any(not isinstance(r.get("head_sha"), str) or r["head_sha"].lower() != sha for r in runs):
    print("pending")  # not the runs of the commit we asked about
    sys.exit(0)
def concluded(r):  # finished, though GitHub sometimes leaves the status at in_progress
    return r.get("status") == "completed" or r.get("conclusion") is not None
def ours(r, name):
    app = r.get("app")
    return isinstance(app, dict) and app.get("id") == app_id and r.get("name") == name
def required_run(r):
    return any(ours(r, name) for name in required)
if any(not concluded(r) for r in runs):
    print("pending")
    sys.exit(0)
if any(r.get("conclusion") not in ("success", "skipped", "neutral")
       for r in runs if not required_run(r)):
    print("failed")
    sys.exit(0)
missing = False
for name in required:
    mine = [r for r in runs if ours(r, name)]
    if not mine:
        missing = True
        continue
    starts = [r.get("started_at") for r in mine]
    if len(mine) > 1 and all(isinstance(t, str) and t for t in starts):
        newest = max(starts)
        mine = [r for r in mine if r["started_at"] == newest]
    if any(r.get("conclusion") != "success" for r in mine):
        print("failed")  # also a skipped or neutral required check
        sys.exit(0)
print("none" if missing else "passed")
PY
  verdict="$(python3 -c "$py" "scripts backend frontend" 15368 "$sha" <<<"$body" 2>/dev/null)" || verdict=""
  case "$verdict" in
    passed|failed|pending|none) echo "$verdict" ;;
    *) echo "pending" ;;
  esac
}

# What to do with a check_result verdict: prints "deploy" for "passed" and
# "blocked" for "failed"; anything else (pending, none, unreachable, or a
# word nobody knows) is "wait". Only "passed" ever deploys.
deploy_gate_action() {
  case "${1:-}" in
    passed) echo "deploy" ;;
    failed) echo "blocked" ;;
    *) echo "wait" ;;
  esac
}

# Succeeds when the commit must pass the GitHub checks before deploying:
# $1 = --force given (true/false), $2 = weekly rebuild of the running commit
# (true/false). CHRUPIPE_SKIP_CHECKS=1 skips the checks too.
checks_required() {
  [[ "${1:-false}" == false && "${2:-false}" == false && "${CHRUPIPE_SKIP_CHECKS:-0}" != "1" ]]
}

# Copies data/ into backups/$2 using the freshly built backend image (the files
# in data/ belong to the container's root user). The backend is stopped first
# so the SQLite database is copied in a consistent state. It stays down during
# the copy, so the archive video cache (gigabytes, rebuilt by the app) is left
# out; chrupipe-rollback.sh leaves that folder alone too.
backup_data() {
  local repo_dir="$1" name="$2"; shift 2
  local compose=("$@")
  mkdir -p "$repo_dir/backups"
  "${compose[@]}" stop backend >/dev/null 2>&1 || true
  "${compose[@]}" run --rm --no-deps -T -v "$repo_dir/backups:/backups" \
    --entrypoint tar backend czf "/backups/$name" --anchored --exclude=./archive-hls --exclude=./podcast-directory -C /app/data . || return 1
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
  if checks_required "$force" "$refresh"; then
    local verdict
    verdict="$(check_result "$(git remote get-url "$remote")" "$target")"
    case "$(deploy_gate_action "$verdict")" in
      deploy) ;;
      blocked)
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
