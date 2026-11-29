#!/usr/bin/env bash
#
# install-autoupdate.sh
#
# Sets up a systemd timer that runs chrupipe-autoupdate.sh every few minutes.
# Usage (from anywhere):   sudo ./deploy/install-autoupdate.sh [minutes]
# Remove it again with:    sudo ./deploy/install-autoupdate.sh --uninstall

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo $0 $*" >&2
  exit 1
fi

if [[ "${1:-}" == "--uninstall" ]]; then
  systemctl disable --now chrupipe-autoupdate.timer 2>/dev/null || true
  rm -f /etc/systemd/system/chrupipe-autoupdate.{service,timer}
  systemctl daemon-reload
  echo "Auto-update removed."
  exit 0
fi

interval_min="${1:-5}"
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
run_as="${SUDO_USER:-$(stat -c %U "$repo_dir")}"

if [[ "$run_as" == "root" ]]; then
  echo "Note: the update will run as root. Run with sudo from your normal user to use that user instead."
elif ! id -nG "$run_as" | grep -qw docker; then
  echo "Warning: $run_as is not in the docker group, so the update can't run docker." >&2
  echo "Fix with: sudo usermod -aG docker $run_as" >&2
fi

chmod +x "$repo_dir/deploy/chrupipe-autoupdate.sh"

cat > /etc/systemd/system/chrupipe-autoupdate.service <<UNIT
[Unit]
Description=Pull and rebuild ChruPipe when its git branch changes
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$run_as
WorkingDirectory=$repo_dir
ExecStart=/usr/bin/env bash $repo_dir/deploy/chrupipe-autoupdate.sh
UNIT

cat > /etc/systemd/system/chrupipe-autoupdate.timer <<UNIT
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
systemctl enable --now chrupipe-autoupdate.timer

echo "Auto-update installed for $repo_dir (runs as $run_as, every $interval_min min)."
echo "  Run now:     sudo systemctl start chrupipe-autoupdate"
echo "  Watch logs:  journalctl -u chrupipe-autoupdate -f"
echo "  Next run:    systemctl list-timers chrupipe-autoupdate.timer"
