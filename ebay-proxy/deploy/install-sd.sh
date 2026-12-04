#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/inventory"
DATA_DIR="${APP_DIR}/server-data"
SERVICE_USER="inventory"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo ./deploy/install-sd.sh"
  exit 1
fi

echo "Installing base packages..."
apt-get update
apt-get install -y ca-certificates curl rsync sqlite3 ufw

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi

if [[ "${NODE_MAJOR}" -lt 22 ]]; then
  echo "Installing Node.js 24..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  useradd --system --home "${APP_DIR}" --shell /usr/sbin/nologin "${SERVICE_USER}"
fi

mkdir -p "${APP_DIR}" "${DATA_DIR}"

echo "Copying server files..."
rsync -a \
  --exclude node_modules \
  --exclude server-data \
  --exclude .env \
  "${SCRIPT_DIR}/" "${APP_DIR}/"

if [[ -f "${SCRIPT_DIR}/.env" && ! -f "${APP_DIR}/.env" ]]; then
  cp "${SCRIPT_DIR}/.env" "${APP_DIR}/.env"
fi

echo "Installing dependencies..."
cd "${APP_DIR}"
if [[ -f package-lock.json ]]; then
  npm ci --omit=dev
else
  npm install --omit=dev
fi

chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"

echo "Installing systemd service..."
install -m 0644 "${SCRIPT_DIR}/deploy/inventory-sd.service" /etc/systemd/system/inventory.service
systemctl daemon-reload
systemctl enable inventory
systemctl restart inventory

echo "Configuring firewall..."
ufw allow 22/tcp >/dev/null 2>&1 || true
ufw allow from 192.168.0.0/16 to any port 4000 proto tcp >/dev/null 2>&1 || true
if ip link show tailscale0 >/dev/null 2>&1; then
  ufw allow in on tailscale0 >/dev/null 2>&1 || true
fi
ufw --force enable >/dev/null 2>&1 || true

sleep 2

echo
echo "Service status:"
systemctl --no-pager --full status inventory | sed -n '1,12p' || true

KEY="$(node -e "const fs=require('fs');try{console.log(JSON.parse(fs.readFileSync(process.argv[1],'utf8')).inventoryKey||'')}catch{}" "${DATA_DIR}/config.json" 2>/dev/null || true)"

echo
echo "Inventory server installed on the SD card."
echo "  Local URL: http://$(hostname).local:4000"
echo "  Tailscale URL (if installed): http://$(hostname):4000"
if [[ -n "${KEY}" ]]; then
  echo "  API key:   ${KEY}"
else
  echo "  API key:   check 'journalctl -u inventory -n 20'"
fi
echo
echo "Back up /opt/inventory/server-data regularly."
