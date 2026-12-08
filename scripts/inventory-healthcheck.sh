#!/usr/bin/env bash
# Health check for the inventory API. Runs from cron every few minutes.
# Silent when healthy; restarts the service (passwordless) when it is not.
set -u
export PATH=/usr/local/bin:/usr/bin:/bin

LOG="${HOME}/.local/state/inventory-health.log"
URL="${HEALTH_URL:-http://127.0.0.1:4000/health}"
mkdir -p "$(dirname "$LOG")"

stamp() { date '+%F %T'; }
check() { curl -fsS -m 5 -o /dev/null "$URL"; }

# Healthy: do nothing.
if check; then
  exit 0
fi

echo "[$(stamp)] health check failed for $URL" >>"$LOG"
sudo -n systemctl restart inventory >/dev/null 2>&1
sleep 4

if check; then
  echo "[$(stamp)] restarted inventory service successfully" >>"$LOG"
  exit 0
fi

echo "[$(stamp)] STILL UNHEALTHY after restart; check: journalctl -u inventory -n 50" >>"$LOG"
exit 1
