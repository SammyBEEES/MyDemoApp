#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="/opt/inventory/server-data"
BACKUP_DIR="/opt/inventory/backups"
KEEP_DAYS="${KEEP_DAYS:-14}"

if [[ ! -f "${DATA_DIR}/inventory.db" ]]; then
  echo "No database at ${DATA_DIR}/inventory.db"
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
STAMP="$(date +%F-%H%M)"
sqlite3 "${DATA_DIR}/inventory.db" ".backup '${BACKUP_DIR}/inventory-${STAMP}.db'"
find "${BACKUP_DIR}" -type f -name 'inventory-*.db' -mtime +"${KEEP_DAYS}" -delete

echo "Backup complete: ${BACKUP_DIR}/inventory-${STAMP}.db"
