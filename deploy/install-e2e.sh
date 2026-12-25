#!/usr/bin/env bash
#
# install-e2e.sh
#
# Sets up a systemd timer that runs run-e2e.sh every 5 minutes, which tests Dev
# once after each update. Run it in the Dev checkout, after run-e2e.sh --setup:
#   sudo ./deploy/install-e2e.sh
# Remove it again with:
#   sudo ./deploy/install-e2e.sh --uninstall

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo $0 $*" >&2
  exit 1
fi

name="chrupipe-e2e" interval_min=5 uninstall=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall) uninstall=true ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if [[ "$uninstall" == true ]]; then
  systemctl disable --now "$name.timer" 2>/dev/null || true
  rm -f "/etc/systemd/system/$name.service" "/etc/systemd/system/$name.timer"
  systemctl daemon-reload
  echo "Automatic tests removed."
  exit 0
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
run_as="${SUDO_USER:-$(stat -c %U "$repo_dir")}"

if [[ "$run_as" == "root" ]]; then
  echo "Run this with sudo from your normal user, so the tests don't run as root." >&2
  exit 1
elif ! grep -qw docker <<<"$(id -nG "$run_as")"; then
  echo "Warning: $run_as is not in the docker group, so the tests can't run docker." >&2
  echo "Fix with: sudo usermod -aG docker $run_as" >&2
fi

cat > "/etc/systemd/system/$name.service" <<UNIT
[Unit]
Description=Browser tests against ChruPipe Dev ($repo_dir)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$run_as
WorkingDirectory=$repo_dir
Nice=10
# Longer than the wait, the build and the 20 minute test limit together
TimeoutStartSec=40min
ExecStart=/usr/bin/env bash $repo_dir/deploy/run-e2e.sh
UNIT

cat > "/etc/systemd/system/$name.timer" <<UNIT
[Unit]
Description=Test ChruPipe Dev after it was updated

[Timer]
OnBootSec=5min
OnUnitActiveSec=${interval_min}min
RandomizedDelaySec=30

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now "$name.timer"

echo "Automatic tests installed for $repo_dir (runs as $run_as, checks every $interval_min min)."
echo "  Run now:     ./deploy/run-e2e.sh --now"
echo "  Watch logs:  journalctl -u $name -f"
