#!/usr/bin/env bash
# Store eBay OAuth credentials for Sell Finances (real fees) in the service env.
# Run as your normal user; it uses sudo only to write the env file and restart.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/inventory/.env}"

echo "eBay OAuth setup"
echo "Get these from developer.ebay.com -> Your Application -> Application Keys / User Tokens."
echo

read -r -p "App ID (Client ID): " CLIENT_ID
read -r -s -p "Cert ID (Client Secret): " CLIENT_SECRET
echo
read -r -p "RuName: " RUNAME

if [[ -z "$CLIENT_ID" || -z "$CLIENT_SECRET" || -z "$RUNAME" ]]; then
  echo "All three values are required." >&2
  exit 1
fi

sudo touch "$ENV_FILE"
# Remove any previous values so re-running replaces instead of duplicating.
sudo sed -i '/^EBAY_CLIENT_ID=/d; /^EBAY_CLIENT_SECRET=/d; /^EBAY_RUNAME=/d' "$ENV_FILE"

sudo tee -a "$ENV_FILE" >/dev/null <<EOF
EBAY_CLIENT_ID=$CLIENT_ID
EBAY_CLIENT_SECRET=$CLIENT_SECRET
EBAY_RUNAME=$RUNAME
EOF

echo
echo "Written to $ENV_FILE (keys only, values not shown)."
sudo systemctl restart inventory
sleep 3

if curl -fsS -m 5 http://127.0.0.1:4000/health >/dev/null; then
  echo "Service restarted and healthy."
  curl -fsS -m 5 http://127.0.0.1:4000/api/ebay/oauth/status || true
  echo
else
  echo "Service did not come back healthy. Check: journalctl -u inventory -n 50" >&2
  exit 1
fi
