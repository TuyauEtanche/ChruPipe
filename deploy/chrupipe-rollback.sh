#!/usr/bin/env bash
#
# chrupipe-rollback.sh
#
# Goes back to the version that ran before the last update, and by default
# restores the data backup taken just before that update.
#
#   ./deploy/chrupipe-rollback.sh              # asks before doing anything
#   ./deploy/chrupipe-rollback.sh --yes        # no question
#   ./deploy/chrupipe-rollback.sh --keep-data  # code only, keep today's data
#
# Restoring the backup undoes everything saved since that update (watch
# history, new subscriptions...), but is the safe choice when the bad
# release changed the database. --keep-data keeps it. The archive video cache
# (data/archive-hls) and the podcast show list (data/podcast-directory) aren't
# in the backups and are always left as they are.
#
# Afterwards the copy is pinned to the older commit and auto-update pauses,
# so the bad release isn't redeployed. Resume with: git switch <branch>
# (the script prints the exact command).

main() {
  set -euo pipefail

  local repo_dir
  repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  cd "$repo_dir"

  local yes=false keep_data=false arg
  for arg in "$@"; do
    case "$arg" in
      --yes|-y) yes=true ;;
      --keep-data) keep_data=true ;;
      *) echo "Unknown option: $arg" >&2; return 2 ;;
    esac
  done

  exec 9>"$repo_dir/.git/chrupipe-autoupdate.lock"
  if ! flock -n 9; then
    echo "An update is running right now; try again in a minute."
    return 1
  fi

  local prev_file="$repo_dir/.git/chrupipe-previous-commit"
  local backup_file="$repo_dir/.git/chrupipe-previous-backup"
  if [[ ! -f "$prev_file" ]]; then
    echo "No previous version recorded yet (one is recorded at each update)."
    return 1
  fi
  local prev backup=""
  prev="$(cat "$prev_file")"
  [[ -f "$backup_file" ]] && backup="$(cat "$backup_file")"
  if [[ "$keep_data" == false && ( -z "$backup" || ! -f "$repo_dir/backups/$backup" ) ]]; then
    echo "The data backup for that update is missing. Run with --keep-data to roll back the code only."
    return 1
  fi

  echo "Current:  $(git --no-pager log -1 --format='%h %s')"
  echo "Go back to: $(git --no-pager log -1 --format='%h %s' "$prev")"
  if [[ "$keep_data" == false ]]; then
    echo "Data:     restore backups/$backup (changes saved since then are lost)"
  else
    echo "Data:     keep as it is"
  fi
  if [[ "$yes" == false ]]; then
    read -r -p "Roll back? [y/N] " answer
    [[ "$answer" == [yY]* ]] || { echo "Nothing changed."; return 0; }
  fi

  local compose=(docker compose)
  if ! docker compose version >/dev/null 2>&1; then compose=(docker-compose); fi

  local branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  [[ "$branch" != "HEAD" ]] && echo "$branch" > "$repo_dir/.git/chrupipe-pinned-from"
  git checkout --quiet --detach "$prev"

  export GIT_SHA
  GIT_SHA="$(git rev-parse --short HEAD)"
  "${compose[@]}" build

  if [[ "$keep_data" == false ]]; then
    echo "Restoring backups/$backup"
    "${compose[@]}" stop backend
    # Everything but the cache goes, also a newpipe.db-wal or -journal: SQLite
    # would apply a leftover one to the restored database. Backups made before
    # the cache was left out still hold a copy of it; that copy is skipped.
    "${compose[@]}" run --rm --no-deps -T -v "$repo_dir/backups:/backups:ro" \
      --entrypoint sh backend -c \
      'find /app/data -mindepth 1 -maxdepth 1 ! -name archive-hls ! -name podcast-directory -exec rm -rf {} + &&
        tar xzf "/backups/$1" --anchored --exclude=./archive-hls --exclude=./podcast-directory -C /app/data' _ "$backup"
  fi
  "${compose[@]}" up -d --remove-orphans
  echo "$prev" > "$repo_dir/.git/chrupipe-deployed-commit"
  rm -f "$prev_file" "$backup_file"

  local from="the deploy branch"
  [[ -f "$repo_dir/.git/chrupipe-pinned-from" ]] && from="$(cat "$repo_dir/.git/chrupipe-pinned-from")"
  echo "Rolled back to $GIT_SHA. Auto-update is paused while pinned."
  echo "Resume once a fix is out: git switch $from"
}

main "$@"
exit $?
