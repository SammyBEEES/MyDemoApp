#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo ./deploy/install-convenience.sh"
  exit 1
fi

echo "Updating server code..."
install -m 0644 "${SCRIPT_DIR}/inventory.js" /opt/inventory/inventory.js
chown inventory:inventory /opt/inventory/inventory.js

echo "Installing 'inv' command..."
install -m 0755 "${SCRIPT_DIR}/deploy/inventory-cli.sh" /usr/local/bin/inv
rm -f /usr/local/bin/inventory

echo "Installing backup script..."
install -m 0755 "${SCRIPT_DIR}/deploy/backup-local.sh" /opt/inventory/deploy/backup-local.sh
chown root:root /opt/inventory/deploy/backup-local.sh

echo "Installing sudo rules..."
cat > /etc/sudoers.d/inventory <<'EOF'
sammyb ALL=(root) NOPASSWD: /usr/bin/systemctl restart inventory
sammyb ALL=(root) NOPASSWD: /usr/bin/journalctl -u inventory *
sammyb ALL=(root) NOPASSWD: /opt/inventory/deploy/backup-local.sh
sammyb ALL=(root) NOPASSWD: /usr/bin/cat /opt/inventory/server-data/config.json
EOF
chmod 0440 /etc/sudoers.d/inventory
visudo -cf /etc/sudoers.d/inventory

echo "Installing daily database backup..."
cat > /etc/cron.d/inventory-backup <<'EOF'
0 3 * * * root /opt/inventory/deploy/backup-local.sh >/var/log/inventory-backup.log 2>&1
EOF
chmod 0644 /etc/cron.d/inventory-backup

systemctl restart inventory
sleep 1

echo
echo "Done. Try:"
echo "  inv status"
echo "  inv restart"
echo "  inv logs"
echo "  inv backup"
echo "  inv key"
echo "  inv url"
echo
echo "A database-only backup runs nightly at 03:00 into /opt/inventory/backups."
echo "That protects against database corruption, but not SD-card failure."
