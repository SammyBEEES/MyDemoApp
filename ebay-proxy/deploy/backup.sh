#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-/mnt/inventory-data/server-data}"
BACKUP_DIR="${BACKUP_DIR:-/mnt/inventory-backup}"
KEEP_DAYS="${KEEP_DAYS:-7}"

if [[ ! -f "${DATA_DIR}/inventory.db" ]]; then
  echo "No database found at ${DATA_DIR}/inventory.db"
  exit 1
fi

mkdir -p "${BACKUP_DIR}/db" "${BACKUP_DIR}/uploads"

STAMP="$(date +%F-%H%M)"
sqlite3 "${DATA_DIR}/inventory.db" ".backup '${BACKUP_DIR}/db/inventory-${STAMP}.db'"
rsync -a "${DATA_DIR}/uploads/" "${BACKUP_DIR}/uploads/"
find "${BACKUP_DIR}/db" -type f -name 'inventory-*.db' -mtime +"${KEEP_DAYS}" -delete

echo "Backup complete: ${BACKUP_DIR}/db/inventory-${STAMP}.db"
