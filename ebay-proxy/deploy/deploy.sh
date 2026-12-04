#!/usr/bin/env bash
# Deploy the server in this repo (ebay-proxy/) to /opt/inventory and restart it.
#
#   sudo ./deploy/deploy.sh              # deploy current working tree
#   sudo ./deploy/deploy.sh --dry-run    # show what would change, do nothing
#   sudo ./deploy/deploy.sh --rollback   # restore the newest snapshot
#   sudo ./deploy/deploy.sh --list       # list snapshots
#
# Safety properties:
#   - syntax-checks every JS file before touching the live directory
#   - snapshots the current /opt/inventory before syncing (rollback on failure)
#   - never touches server-data/ (database + photos), .env, or node_modules/
#   - restarts the service, then health-checks; restores the snapshot if it fails
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

SERVICE="${SERVICE:-inventory}"
APP_DIR="${APP_DIR:-/opt/inventory}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_ROOT="$APP_DIR/deploy/rollback"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:4000/health}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$BACKUP_ROOT/$STAMP"

# Files/dirs that must never be overwritten or deleted by a deploy.
PROTECT=(
  --exclude 'node_modules/'
  --exclude 'server-data/'
  --exclude 'backups/'
  --exclude '.env'
  --exclude 'deploy/'
)

log()  { printf '\n==> %s\n' "$*"; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

need_root() {
  [[ ${EUID} -eq 0 ]] || die "run this with sudo: sudo $0"
}

check_syntax() {
  local file failed=0 errfile
  # mktemp, not a fixed path: a stale /tmp file owned by another user is
  # unwritable when this script runs as root (fs.protected_regular).
  errfile="$(mktemp "${TMPDIR:-/tmp}/deploy-syntax.XXXXXX")"
  shopt -s nullglob
  for file in "$SRC_DIR"/*.js; do
    if ! node --check "$file" 2>"$errfile"; then
      printf 'syntax error in %s:\n' "$(basename "$file")" >&2
      cat "$errfile" >&2
      failed=1
    fi
  done
  shopt -u nullglob
  rm -f "$errfile"
  [[ $failed -eq 0 ]] || die "fix the syntax errors above; nothing was deployed"
}

wait_healthy() {
  local i
  for i in $(seq 1 30); do
    if curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

case "${1:-}" in
  --list)
    if [[ -d $BACKUP_ROOT ]]; then
      ls -1 "$BACKUP_ROOT"
    else
      echo "no snapshots yet"
    fi
    exit 0
    ;;
  --rollback)
    need_root
    [[ -d $BACKUP_ROOT ]] || die "no snapshots in $BACKUP_ROOT"
    target="${2:-}"
    if [[ -z $target ]]; then
      target="$(ls -1 "$BACKUP_ROOT" | sort | tail -1)"
    fi
    [[ -d "$BACKUP_ROOT/$target" ]] || die "no snapshot named $target"
    log "restoring snapshot $target"
    rsync -a --delete "${PROTECT[@]}" "$BACKUP_ROOT/$target/" "$APP_DIR/"
    chown -R inventory:inventory "$APP_DIR"
    log "restarting $SERVICE"
    systemctl restart "$SERVICE"
    wait_healthy && log "healthy again" || die "still unhealthy after rollback"
    exit 0
    ;;
  --dry-run)
    check_syntax
    log "changes that would be deployed"
    rsync -ain --delete "${PROTECT[@]}" "$SRC_DIR/" "$APP_DIR/"
    exit 0
    ;;
  "") ;;
  *) die "unknown option: $1 (use --dry-run, --rollback, --list)" ;;
esac

need_root
[[ -f "$SRC_DIR/server.js" ]] || die "no server.js in $SRC_DIR"

log "checking source syntax"
check_syntax

log "changes to deploy"
changes="$(rsync -ain --delete "${PROTECT[@]}" "$SRC_DIR/" "$APP_DIR/")"
if [[ -z $changes ]]; then
  log "nothing to deploy; $APP_DIR is already up to date"
  exit 0
fi
printf '%s\n' "$changes" | sed 's/^/    /'

log "snapshotting current $APP_DIR to $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"
rsync -a --exclude 'node_modules/' --exclude 'server-data/' --exclude 'backups/' \
  --exclude 'deploy/rollback/' "$APP_DIR/" "$BACKUP_DIR/"

log "syncing files"
rsync -a --delete "${PROTECT[@]}" "$SRC_DIR/" "$APP_DIR/"
chown -R inventory:inventory "$APP_DIR"

if ! cmp -s "$APP_DIR/package.json" "$BACKUP_DIR/package.json"; then
  log "package.json changed; installing production dependencies"
  ( cd "$APP_DIR" && runuser -u inventory -- npm install --omit=dev --no-audit --no-fund )
fi

log "restarting $SERVICE"
systemctl restart "$SERVICE"

if wait_healthy; then
  log "deployed and healthy"
  exit 0
fi

log "health check failed - rolling back"
rsync -a --delete "${PROTECT[@]}" "$BACKUP_DIR/" "$APP_DIR/"
chown -R inventory:inventory "$APP_DIR"
systemctl restart "$SERVICE"
if wait_healthy; then
  die "deploy failed; previous version restored and healthy"
fi
die "deploy failed and rollback is unhealthy - check: journalctl -u $SERVICE -n 50"
