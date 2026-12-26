#!/usr/bin/env bash
#
# run-e2e.sh: runs the phone-sized browser tests (e2e/) against Dev. See e2e/README.md.
#
#   ./deploy/run-e2e.sh --setup   once: asks for the test profile's name and temporary password
#   ./deploy/run-e2e.sh           the timer's tick: the short run if Dev was updated since the
#                                 last tested commit, else once a night (03:00 to 06:00) the full run
#   ./deploy/run-e2e.sh --now     the short run, regardless
#   ./deploy/run-e2e.sh --now --full   all tests, regardless
#
# The result is also posted to Dev (its /dev-tests page). From another checkout than the one
# Dev is deployed from, only with --upload.
#
# Exit 0 when the run happened, whatever the tests said. The password is never on a
# command line, in the journal or in a result, and never enters the test container:
# this script signs in, hands the container the session only, and signs out.
#
# Settings (environment): CHRUPIPE_E2E_DEV_DIR (the checkout Dev is deployed from,
# default this one), CHRUPIPE_E2E_URL (--setup only, Dev's address).
#
# Everything is inside main() so bash reads the whole script before running it,
# as `git pull` can replace this file.

image="chrupipe-e2e"
keep_runs=10
usage="usage: run-e2e.sh [--setup|--now [--full]] [--upload]"
work="" api_url="" jar="" spare_jar="" signed_in=false container="" set_name=short upload=false

die() { echo "run-e2e: $*" >&2; exit 1; }

cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
  if [[ "$signed_in" == true ]]; then
    api POST /api/auth/logout </dev/null >/dev/null || true
    if [[ -n "$spare_jar" ]]; then jar="$spare_jar"; api POST /api/auth/logout </dev/null >/dev/null || true; fi
  fi
  if [[ -n "$work" ]]; then rm -rf "$work"; fi
}

# api METHOD PATH [TYPE]: the request body comes from stdin, the reply goes to $work/reply; prints the status
api() {
  local code
  # On a lost connection curl prints a status of its own and fails: keep just one
  code="$(curl -sS --max-time 20 -o "$work/reply" -w '%{http_code}' -b "$jar" -c "$jar" \
    -H 'X-Requested-With: ChruPipe' -H "Content-Type: ${3:-application/json}" \
    -X "$1" --data-binary @- "$api_url$2" 2>/dev/null)" || code=000
  echo "$code"
}

# json_get FIELD: a field of the last reply, empty when it isn't there
json_get() {
  python3 -I -c 'import json,sys
try: v = json.load(open(sys.argv[1])).get(sys.argv[2])
except Exception: v = None
print("" if v is None else str(v).lower() if isinstance(v, bool) else v)' "$work/reply" "$1"
}

# The Dev copy installs as "StaveCast Dev" (frontend/vite.config.ts)
is_dev_build() {
  local manifest
  manifest="$(curl -fsS --max-time 20 "$api_url/manifest.webmanifest" 2>/dev/null)" || return 1
  grep -Eq '"name"[[:space:]]*:[[:space:]]*"StaveCast Dev"' <<<"$manifest"
}

# Empty when the frontend refuses the connection (an update is swapping it): never ends the script
served() { # served FIELD: a field of /version.json
  curl -fsS --max-time 10 "$api_url/version.json" 2>/dev/null |
    python3 -I -c 'import json,sys
try: print(json.load(sys.stdin).get(sys.argv[1]) or "")
except Exception: print("")' "$1" || true
}

# The frontend serves /version.json before the backend is up (and an update stops the backend
# for its backup while the old build is still served), so both must answer
ready() { # ready BUILD
  [[ "$(served build)" == "$1" ]] &&
    [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$api_url/api/auth/status" 2>/dev/null)" == 200 ]]
}

sign_in() { # sign_in USERNAME PASSWORD: prints the status
  E2E_U="$1" E2E_P="$2" python3 -I -c 'import json,os
print(json.dumps({"username": os.environ["E2E_U"], "password": os.environ["E2E_P"]}))' |
    api POST /api/auth/login
}

setup() {
  local username password new_password status url default_ip
  default_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  url="${CHRUPIPE_E2E_URL:-http://${default_ip:-127.0.0.1}:3001}"
  api_url="${url%/}"
  is_dev_build || die "$api_url is not a Dev build (or can't be reached). Set CHRUPIPE_E2E_URL to Dev's address."
  echo "Dev found at $api_url."
  read -r -p "Test profile name [Tests]: " username
  username="${username:-Tests}"
  echo "Every run erases this profile's history, queue, Watch later, subscriptions, hidden videos, liked songs, saved albums, podcast progress, followed shows and downloads."
  read -r -s -p "Its temporary password: " password
  echo
  status="$(sign_in "$username" "$password")"
  [[ "$status" == 200 ]] || die "sign-in failed (HTTP $status). Not retrying: too many tries lock the profile."
  signed_in=true
  [[ "$(json_get isAdmin)" == false ]] || die "that is an admin profile. Use a normal profile."
  new_password="Aa1-$(python3 -I -c 'import secrets; print(secrets.token_urlsafe(30))')"
  # Written before the change, so a cut-off run never leaves a password nobody has
  mkdir -p "$config_dir"
  chmod 700 "$config_dir"
  printf 'E2E_URL=%s\nE2E_USERNAME=%s\nE2E_PASSWORD=%s\n' "$api_url" "$username" "$new_password" >"$config_dir/env.new"
  chmod 600 "$config_dir/env.new"
  status="$(E2E_C="$password" E2E_N="$new_password" python3 -I -c 'import json,os
print(json.dumps({"currentPassword": os.environ["E2E_C"], "newPassword": os.environ["E2E_N"]}))' |
    api POST /api/auth/password)"
  if [[ "$status" == 000 ]]; then
    die "no reply to the password change, so it may or may not have happened. The new password is kept in $config_dir/env.new: if the temporary one no longer works, rename that file to env."
  fi
  [[ "$status" == 204 ]] || { rm -f "$config_dir/env.new"; die "could not change the password (HTTP $status)."; }
  mv "$config_dir/env.new" "$config_dir/env"
  rm -f "$state_dir/sign-in-refused"
  echo "Done. Saved to $config_dir/env (only you can read it)."
}

env_value() { sed -n "s/^$1=//p" "$config_dir/env" | head -n 1; }

# failed_run NAME REASON: a result for a run whose tests never produced one
failed_run() {
  python3 -I "$repo_dir/deploy/e2e-result.py" --out "$run_dir" --commit "$commit" --version "$version" \
    --start "$start" --set "$set_name" --failure "$1" "$2"
}

# The files in the run folder stay the record: a failed upload only says so
upload_run() {
  local status id n
  python3 -I "$repo_dir/deploy/e2e-result.py" --prepare-upload "$run_dir" "$work/upload" || { echo "Upload to Dev failed: no upload was prepared."; return 0; }
  status="$(api POST /api/dev-tests/runs <"$work/upload/result.json")"
  if [[ "$status" != 201 ]]; then
    echo "Upload to Dev failed (HTTP $status)."
    return 0
  fi
  id="$(json_get id)"
  [[ "$id" =~ ^[0-9A-Za-z-]+$ ]] || { echo "Upload to Dev failed: no run id in the reply."; return 0; }
  for n in 0 1 2 3 4 5 6 7 8 9; do
    [[ -f "$work/upload/$n.jpg" ]] || continue
    status="$(api POST "/api/dev-tests/runs/$id/screenshots/$n" image/jpeg <"$work/upload/$n.jpg")"
    [[ "$status" == 204 ]] || echo "Upload of screenshot $n failed (HTTP $status)."
  done
}

finish_run() {
  if [[ "$signed_in" == true ]] && { [[ "$upload" == true ]] || [[ "$repo_dir" -ef "$dev_dir" ]]; }; then upload_run; fi
  # Another checkout tests with its own tests: the automatic run with the merged ones must still happen
  if [[ "$repo_dir" -ef "$dev_dir" ]]; then
    echo "$commit" >"$state_dir/last-tested"
    if [[ "$set_name" == full ]]; then clock +%F >"$state_dir/last-full"; fi
  fi
  # Run folders start with a UTC time, so names sort by age
  local old
  while IFS= read -r old; do rm -rf "${state_dir:?}/$old"; done < <(
    cd "$state_dir" && printf '%s\n' 2*Z-* | sort -r | tail -n "+$((keep_runs + 1))")
}

# The server's own time; CHRUPIPE_E2E_CLOCK stands in for it in the unit tests
clock() {
  if [[ -n "${CHRUPIPE_E2E_CLOCK:-}" ]]; then date -d "$CHRUPIPE_E2E_CLOCK" "$@"; else date "$@"; fi
}

# YouTube changes without us, so everything runs once a night even when Dev didn't change
full_due() {
  local hour
  hour="$(clock +%H)"
  [[ "$hour" == 0[345] && "$(cat "$state_dir/last-full" 2>/dev/null)" != "$(clock +%F)" ]]
}

run() {
  local force="$1" username password status waited=0 wait_max="${CHRUPIPE_E2E_WAIT_SECONDS:-300}"
  local commit version="" start run_dir
  commit="$(cat "$dev_dir/.git/chrupipe-deployed-commit" 2>/dev/null)" || die "no deployed commit in $dev_dir/.git"
  if [[ "$force" == false && "$commit" == "$(cat "$state_dir/last-tested" 2>/dev/null)" ]]; then
    if ! full_due; then return 0; fi
    set_name=full
  fi
  # The full run is longer; Playwright's own limit (e2e/playwright.config.ts) is 2 minutes under this one
  local limit=20m
  if [[ "$set_name" == full ]]; then limit=27m; fi
  [[ -f "$config_dir/env" ]] || die "not set up: run $repo_dir/deploy/run-e2e.sh --setup"
  api_url="$(env_value E2E_URL)"
  username="$(env_value E2E_USERNAME)"
  password="$(env_value E2E_PASSWORD)"
  # A refused password is never tried again: enough tries lock the profile
  if [[ -f "$state_dir/sign-in-refused" ]]; then
    echo "The last sign-in was refused; run --setup again." >&2
    return 1
  fi

  start="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  run_dir="$state_dir/$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:7}"
  mkdir -p "$run_dir"

  until ready "${commit:0:7}"; do
    if ((waited >= wait_max)); then
      failed_run "Dev did not come up" "$api_url did not serve ${commit:0:7} with its backend up within $wait_max s"
      finish_run
      return 0
    fi
    sleep 5
    waited=$((waited + 5))
  done
  version="$(served version)"

  if ! is_dev_build; then
    failed_run "Refused: not a Dev build" "$api_url has no DEV marker"
    finish_run
    return 0
  fi

  status="$(sign_in "$username" "$password")"
  if [[ "$status" != 200 ]]; then
    if [[ "$status" == 401 || "$status" == 429 ]]; then touch "$state_dir/sign-in-refused"; fi
    failed_run "Sign-in failed" "HTTP $status"
    finish_run
    return 0
  fi
  signed_in=true
  if [[ "$(json_get isAdmin)" != false || "$(json_get passwordChangeRequired)" == true ]]; then
    failed_run "Refused: profile" "the test profile must be a normal profile with its password set by --setup"
    finish_run
    return 0
  fi

  # A second sign-in for the sign-out test to end, so the run's own session stays
  local run_jar="$jar"
  jar="$work/spare-cookies"
  : >"$jar"
  if [[ "$(sign_in "$username" "$password")" == 200 ]]; then spare_jar="$jar"; fi
  jar="$run_jar"

  # The container gets the sessions, never the password
  python3 -I - "$jar" "$api_url" "$work/session.json" "$spare_jar" <<'PY'
import json, sys
jar, url, out, spare = sys.argv[1:5]
def read(path):
    cookies = []
    for line in open(path):
        if line.startswith("#HttpOnly_"):
            line = line[len("#HttpOnly_"):]
        elif line.startswith("#"):
            continue
        parts = line.rstrip("\n").split("\t")
        if len(parts) == 7:
            cookies.append({"name": parts[5], "value": parts[6], "url": url})
    return cookies
json.dump({"url": url, "cookies": read(jar), "spare": read(spare) if spare else []}, open(out, "w"))
PY
  chmod 600 "$work/session.json"

  local exit_code=0
  if ! docker build -t "$image" "$repo_dir/e2e" >"$run_dir/build.log" 2>&1; then
    failed_run "The test image did not build" "see build.log"
    finish_run
    return 0
  fi
  container="chrupipe-e2e-$$"
  # The container can write to this folder only; nothing the host writes goes in it
  mkdir -p "$run_dir/files"
  set +e
  timeout -k 30 "$limit" docker run --name "$container" --rm --init --shm-size=1g --memory 2g --cpus 2 \
    --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)" -e HOME=/tmp -e "E2E_SET=$set_name" \
    -v "$work/session.json:/session/session.json:ro" -v "$run_dir/files:/results" \
    "$image" 2>&1 |
    python3 -I "$repo_dir/deploy/e2e-result.py" --redact "$work/session.json" >"$run_dir/tests.log"
  exit_code=${PIPESTATUS[0]}
  set -e
  docker rm -f "$container" >/dev/null 2>&1 || true
  container=""

  # A backend that restarted at the end of the run is waited for; an update shows a new build instead
  local now_build waited_again=0
  until ready "${commit:0:7}"; do
    now_build="$(served build)"
    if ((waited_again >= wait_max)) || [[ -n "$now_build" && "$now_build" != "${commit:0:7}" ]]; then break; fi
    sleep 5
    waited_again=$((waited_again + 5))
  done

  # A deploy during the run: these results belong to neither build
  if ! ready "${commit:0:7}" || [[ "$(cat "$dev_dir/.git/chrupipe-deployed-commit")" != "$commit" ]]; then
    echo "Dev changed during the run; thrown away, the next run tests the new build."
    rm -rf "$run_dir"
    return 0
  fi

  python3 -I "$repo_dir/deploy/e2e-result.py" --out "$run_dir" --commit "$commit" --version "$version" \
    --start "$start" --set "$set_name" --session "$work/session.json" --exit-code "$exit_code"
  finish_run
}

main() {
  set -euo pipefail
  umask 077
  local mode="" arg
  for arg in "$@"; do
    case "$arg" in
      --upload) upload=true ;;
      --full) set_name=full ;;
      --now | --setup) [[ -z "$mode" ]] || die "$usage"; mode="$arg" ;;
      *) die "$usage" ;;
    esac
  done
  [[ "$set_name" == short || "$mode" == --now ]] || die "$usage"
  repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  dev_dir="${CHRUPIPE_E2E_DEV_DIR:-$repo_dir}"
  config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/chrupipe-e2e"
  state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/chrupipe-e2e"
  mkdir -p "$state_dir"

  # Never two at once
  exec 9>"$state_dir/lock"
  if ! flock -n 9; then
    echo "Another test run is going; skipping."
    return 0
  fi

  work="$(mktemp -d)"
  jar="$work/cookies"
  : >"$jar"
  trap cleanup EXIT
  trap 'exit 130' INT TERM

  if [[ "$mode" == --setup ]]; then
    setup
  elif [[ "$mode" == --now ]]; then
    run true
  else
    run false
  fi
}

main "$@"
exit $?
