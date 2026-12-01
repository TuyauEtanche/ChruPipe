#!/usr/bin/env bash
#
# install-webhook.sh
#
# Makes the server update as soon as GitHub has news (a push, or checks that
# finished), instead of waiting up to 5 minutes for the auto-update timer.
# The timers stay installed as a backup in case a message from GitHub is lost.
#
#   sudo ./deploy/install-webhook.sh                 # install or update
#   sudo ./deploy/install-webhook.sh --port 9095     # pick the local port
#   sudo ./deploy/install-webhook.sh --branch main=chrupipe-dev-autoupdate \
#                                    --branch stable=chrupipe-autoupdate
#   sudo ./deploy/install-webhook.sh --uninstall
#
# Without --branch, it finds the installed chrupipe*-autoupdate services and
# the branch each one's folder follows. Run install-autoupdate.sh first.
#
# What it sets up:
#   /etc/chrupipe/webhook-secret     the shared secret (made once, root only)
#   /etc/chrupipe/webhook.json       which branch starts which update
#   /usr/local/lib/chrupipe/chrupipe-webhook.py
#                                    a copy of the listener, so a deploy of dev
#                                    never changes the running listener (re-run
#                                    this script to update it)
#   chrupipe-webhook.service         the listener, on 127.0.0.1 only, as a
#                                    throwaway user with no other rights
#   <update>-webhook.path            one per update service: starts it when the
#                                    listener touches /run/chrupipe-webhook/<update>
#
# Reaching it from GitHub (Tailscale Funnel) and adding the webhook on GitHub
# are separate steps, printed at the end.

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo $0 $*" >&2
  exit 1
fi

etc=/etc/chrupipe lib=/usr/local/lib/chrupipe units=/etc/systemd/system
port=9095 uninstall=false
declare -A branches=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall) uninstall=true ;;
    --port) port="${2:-}"; shift ;;
    --branch)
      pair="${2:-}"; shift
      if [[ ! "$pair" =~ ^([A-Za-z0-9._/-]+)=([A-Za-z0-9_-]+)$ ]]; then
        echo "--branch wants BRANCH=SERVICE, e.g. main=chrupipe-dev-autoupdate" >&2; exit 2
      fi
      branches["${BASH_REMATCH[1]}"]="${BASH_REMATCH[2]}" ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
if [[ ! "$port" =~ ^[0-9]+$ ]] || (( port < 1024 || port > 65535 )); then
  echo "--port must be a number from 1024 to 65535" >&2; exit 2
fi

remove_path_units() {
  local f
  for f in "$units"/*-webhook.path; do
    [[ -e "$f" ]] || continue
    grep -q '^# chrupipe-webhook' "$f" || continue # only ours
    systemctl disable --now "$(basename "$f")" 2>/dev/null || true
    rm -f "$f"
  done
}

if [[ "$uninstall" == true ]]; then
  systemctl disable --now chrupipe-webhook.service 2>/dev/null || true
  remove_path_units
  rm -f "$units/chrupipe-webhook.service" "$lib/chrupipe-webhook.py" "$etc/webhook.json"
  systemctl daemon-reload
  echo "Webhook listener removed. The 5-minute timers keep updating as before."
  echo "The secret is kept in $etc/webhook-secret; delete it by hand if you want."
  exit 0
fi

command -v python3 >/dev/null || { echo "python3 is needed: sudo apt install python3" >&2; exit 1; }
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Runs git in a copy's folder as the folder's owner (git refuses other users' repos)
git_in() {
  local dir="$1"; shift
  sudo -u "$(stat -c %U "$dir")" git -C "$dir" "$@"
}

# The branch a copy follows: its checked-out branch, or the one a rollback paused
branch_of() {
  local dir="$1" b
  b="$(git_in "$dir" rev-parse --abbrev-ref HEAD 2>/dev/null)" || return 1
  if [[ "$b" == "HEAD" && -f "$dir/.git/chrupipe-pinned-from" ]]; then
    b="$(cat "$dir/.git/chrupipe-pinned-from")"
  fi
  [[ "$b" != "HEAD" ]] && echo "$b"
}

repository="" first_dir="$repo_dir"
if [[ ${#branches[@]} -eq 0 ]]; then
  for f in "$units"/chrupipe*autoupdate.service; do
    [[ -e "$f" ]] || continue
    name="$(basename "$f" .service)"
    dir="$(sed -n 's/^WorkingDirectory=//p' "$f" | head -1)"
    if [[ -z "$dir" || ! -d "$dir/.git" ]]; then
      echo "Skipping $name: can't find its folder." >&2; continue
    fi
    if ! b="$(branch_of "$dir")"; then
      echo "Skipping $name: can't tell which branch $dir follows." >&2; continue
    fi
    if [[ -n "${branches[$b]:-}" ]]; then
      echo "Both ${branches[$b]} and $name follow $b; use --branch to choose." >&2; exit 1
    fi
    branches["$b"]="$name"; first_dir="$dir"
  done
fi
if [[ ${#branches[@]} -eq 0 ]]; then
  echo "No chrupipe*-autoupdate service found. Run install-autoupdate.sh first, or use --branch." >&2
  exit 1
fi
for b in "${!branches[@]}"; do
  if [[ ! -f "$units/${branches[$b]}.service" ]]; then
    echo "There is no ${branches[$b]}.service (given for branch $b)." >&2; exit 1
  fi
done

# owner/name of the GitHub repo, so pushes to other repos (forks) are ignored
url="$(git_in "$first_dir" remote get-url origin 2>/dev/null || true)"
if [[ "$url" =~ github\.com[:/]([^/]+/[^/]+)$ ]]; then
  repository="${BASH_REMATCH[1]%.git}"
fi

install -d -m 755 "$etc" "$lib"
if [[ ! -s "$etc/webhook-secret" ]]; then
  (umask 077; python3 -c 'import secrets; print(secrets.token_hex(32))' > "$etc/webhook-secret")
  new_secret=true
else
  new_secret=false
fi
chmod 600 "$etc/webhook-secret"; chown root:root "$etc/webhook-secret"

install -m 755 "$repo_dir/deploy/chrupipe-webhook.py" "$lib/chrupipe-webhook.py"

{
  printf '{\n  "listen": "127.0.0.1",\n  "port": %s,\n  "repository": "%s",\n' "$port" "$repository"
  printf '  "trigger_dir": "/run/chrupipe-webhook",\n  "branches": {'
  sep=""
  for b in "${!branches[@]}"; do printf '%s\n    "%s": "%s"' "$sep" "$b" "${branches[$b]}"; sep=","; done
  printf '\n  }\n}\n'
} > "$etc/webhook.json"
python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$etc/webhook.json"

cat > "$units/chrupipe-webhook.service" <<UNIT
[Unit]
Description=ChruPipe: start updates when GitHub sends a webhook
After=network.target

[Service]
ExecStart=/usr/bin/python3 $lib/chrupipe-webhook.py --config $etc/webhook.json
LoadCredential=secret:$etc/webhook-secret
DynamicUser=yes
RuntimeDirectory=chrupipe-webhook
RuntimeDirectoryMode=0755
Restart=on-failure
RestartSec=5
# Nothing to do but listen on 127.0.0.1 and write to /run/chrupipe-webhook
ProtectSystem=strict
ProtectHome=yes
PrivateDevices=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=64M

[Install]
WantedBy=multi-user.target
UNIT

remove_path_units
for b in "${!branches[@]}"; do
  name="${branches[$b]}"
  cat > "$units/$name-webhook.path" <<UNIT
# chrupipe-webhook: made by install-webhook.sh
[Unit]
Description=Start $name when GitHub reports a change on $b

[Path]
PathChanged=/run/chrupipe-webhook/$name
Unit=$name.service

[Install]
WantedBy=paths.target
UNIT
done

systemctl daemon-reload
for b in "${!branches[@]}"; do systemctl enable --now "${branches[$b]}-webhook.path"; done
systemctl enable chrupipe-webhook.service
systemctl restart chrupipe-webhook.service

echo
echo "Webhook listener running on 127.0.0.1:$port for ${repository:-any repository}:"
for b in "${!branches[@]}"; do echo "  $b -> ${branches[$b]}"; done
if [[ "$new_secret" == true ]]; then
  echo
  echo "New secret (paste it into GitHub, step 2 below):"
  cat "$etc/webhook-secret"
fi
cat <<EOF

Next steps:
 1. Let GitHub reach it through Tailscale Funnel, next to the site (the site isn't changed):
      sudo tailscale funnel --bg --set-path /hooks/github http://127.0.0.1:$port
    Check that both are there:  tailscale funnel status
 2. On GitHub: the repo's Settings > Webhooks > Add webhook
      Payload URL:   https://<your Funnel name>/hooks/github
      Content type:  application/json
      Secret:        sudo cat $etc/webhook-secret
      Events:        "Let me select individual events": Pushes and Workflow runs
 3. Watch it work:  journalctl -u chrupipe-webhook -f
EOF
