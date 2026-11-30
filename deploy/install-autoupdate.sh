#!/usr/bin/env bash
#
# install-autoupdate.sh
#
# Sets up a systemd timer that runs chrupipe-autoupdate.sh every few minutes.
# Usage (from anywhere):   sudo ./deploy/install-autoupdate.sh [minutes] [--name NAME]
# Remove it again with:    sudo ./deploy/install-autoupdate.sh --uninstall [--name NAME]
#
# --name gives the timer its own name, needed when a second copy (dev) runs on
# the same machine: sudo ./deploy/install-autoupdate.sh 2 --name chrupipe-dev-autoupdate
# Without it the name is chrupipe-autoupdate.

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo $0 $*" >&2
  exit 1
fi

name="chrupipe-autoupdate" interval_min=5 uninstall=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall) uninstall=true ;;
    --name) name="${2:-}"; shift ;;
    [0-9]*) interval_min="$1" ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
if [[ ! "$name" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "--name may only use letters, digits, _ and -" >&2
  exit 2
fi

if [[ "$uninstall" == true ]]; then
  systemctl disable --now "$name.timer" 2>/dev/null || true
  rm -f "/etc/systemd/system/$name.service" "/etc/systemd/system/$name.timer"
  systemctl daemon-reload
  echo "Auto-update $name removed."
  exit 0
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
run_as="${SUDO_USER:-$(stat -c %U "$repo_dir")}"

if [[ "$run_as" == "root" ]]; then
  echo "Note: the update will run as root. Run with sudo from your normal user to use that user instead."
elif ! id -nG "$run_as" | grep -qw docker; then
  echo "Warning: $run_as is not in the docker group, so the update can't run docker." >&2
  echo "Fix with: sudo usermod -aG docker $run_as" >&2
fi

chmod +x "$repo_dir/deploy/chrupipe-autoupdate.sh"

cat > "/etc/systemd/system/$name.service" <<UNIT
[Unit]
Description=Pull and rebuild ChruPipe ($repo_dir) when its git branch changes
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$run_as
WorkingDirectory=$repo_dir
ExecStart=/usr/bin/env bash $repo_dir/deploy/chrupipe-autoupdate.sh
UNIT

cat > "/etc/systemd/system/$name.timer" <<UNIT
[Unit]
Description=Check for ChruPipe updates every $interval_min minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=${interval_min}min
RandomizedDelaySec=30

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now "$name.timer"

echo "Auto-update $name installed for $repo_dir (runs as $run_as, every $interval_min min)."
echo "  Run now:     sudo systemctl start $name"
echo "  Watch logs:  journalctl -u $name -f"
echo "  Next run:    systemctl list-timers $name.timer"
