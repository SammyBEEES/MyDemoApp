# Setup notes — Orange Pi inventory server

How this deployment is wired, so it doesn't have to be rediscovered. Keep
secrets out of this file: it is committed to git.

## Hardware / OS

- Orange Pi 5 Plus, Armbian 26.11.4 (Debian 13 "trixie"), Node 24.
- Everything (app source, server, database, backups) lives on the 29 GB SD card.
  There is **no SSD**, despite what `ebay-proxy/deploy/README-DEPLOY.md` assumes.
- LAN address `192.168.0.113`; tailnet address `100.74.162.33`
  (`orangepi5-plus`, tailnet `tail0ab41a.ts.net`).

## What runs

| Unit | Port | Source | Purpose |
| --- | --- | --- | --- |
| `inventory.service` | 4000 | `/opt/inventory` | Inventory + eBay API (data in `server-data/`) |
| `expo.service` | 8081 | `~/MyDemoApp` | Metro dev server: phone app + web build |
| `opencode.service` | 4096 | — | OpenCode agent server (web UI / CLI clients) |
| `tailscaled` | — | — | Tailnet access for all of the above |

All four are `enabled` and `Restart=always`: a reboot brings everything back.

## Reaching it

From any device signed into the tailnet:

- **Everything over HTTPS (preferred):** `https://orangepi5-plus.tail0ab41a.ts.net`
  - Web app at `/`, API at `/api/...`, photos at `/uploads/...` (one origin, so no
    CORS and camera/barcode works).
  - In the app set the server URL to exactly `https://orangepi5-plus.tail0ab41a.ts.net`.
- Phone app (Expo Go): `exp://100.74.162.33:8081`
- Inventory web app (no proxy): `http://100.74.162.33:8081` — set server URL to
  `http://100.74.162.33:4000`
- Inventory API: `http://100.74.162.33:4000` (`/health` for a check)
- OpenCode: `http://100.74.162.33:4096`

At home on the same Wi-Fi, `192.168.0.113` works in place of `100.74.162.33`
(`:8081`, `:4000`), except for OpenCode, which is tailnet-only.

**HTTPS via `tailscale serve`** (config lives in tailscaled state, survives reboot;
`tailscale serve reset` removes it):

```
/        → http://127.0.0.1:8081
/api     → http://127.0.0.1:4000/api
/uploads → http://127.0.0.1:4000/uploads
```

`--set-path` **strips** the prefix before proxying, which is why the targets repeat
`/api` and `/uploads` — without that, `/api/inventory/health` arrives at the
server as `/inventory/health` and 404s. Certificates come from Tailscale
(Let's Encrypt), which requires "HTTPS Certificates" enabled in the admin
console. `server.js` sets `trust proxy: 'loopback'` so photo URLs are generated
as `https://` (otherwise they are mixed content and blocked).

**Credentials**

- Inventory API key: in `.env` (`EXPO_PUBLIC_INVENTORY_KEY`) and on the server in
  `/opt/inventory/.env`. Requests use the `x-inventory-key` header.
- OpenCode password: `OPENCODE_PASSWORD` in the systemd override for
  `opencode.service`. Change it there, then `systemctl daemon-reload` + restart.
- SSH: key-only (ed25519). Password login and root login are disabled in
  `/etc/ssh/sshd_config.d/99-hardening.conf`.

## Editing code

**App (phone/web UI)** — files in `~/MyDemoApp`. Metro hot-reloads; no deploy.

**Server (API)** — same files in `~/MyDemoApp/ebay-proxy`, but production runs
the copy in `/opt/inventory`. Deploy with:

```bash
sudo ~/MyDemoApp/ebay-proxy/deploy/deploy.sh            # deploy + restart + health check
sudo ~/MyDemoApp/ebay-proxy/deploy/deploy.sh --dry-run  # preview only
sudo ~/MyDemoApp/ebay-proxy/deploy/deploy.sh --rollback # restore last snapshot
sudo ~/MyDemoApp/ebay-proxy/deploy/deploy.sh --list     # list snapshots
```

The script syntax-checks first, snapshots `/opt/inventory` to
`deploy/rollback/<timestamp>`, protects `.env` / `server-data/` / `backups/` /
`node_modules/`, then restarts and rolls back automatically if `/health` fails.

## Backups

1. **Local DB backup** — root cron, daily 03:00, script
   `/opt/inventory/deploy/backup-local.sh` → `/opt/inventory/backups/*.db`,
   14-day retention. Runs only while the Pi is on.
2. **Off-site archive** — user cron (`sammyb`), hourly at :20, script
   `~/bin/inventory-offsite-backup.sh`. Builds one `.tar.gz` per day (SQLite
   `.backup` snapshot + `uploads/`), sends it to the PC with Taildrop, retries
   until delivered. State in `~/.local/state/inventory-offsite/`.
   - Target hostname: `~/.config/inventory-offsite/target`
     (`sammyb.tail0ab41a.ts.net`).
   - On the PC, a Scheduled Task "Move Inventory Backups" sweeps
     `inventory-*.tar.gz` from Downloads into `C:\Backups\Inventory`.

**Restore**

```bash
sudo systemctl stop inventory
mkdir -p /tmp/restore && tar -xzf inventory-YYYY-MM-DD-HHMM.tar.gz -C /tmp/restore
sudo cp /tmp/restore/inventory.db /opt/inventory/server-data/inventory.db
sudo cp -a /tmp/restore/uploads/. /opt/inventory/server-data/uploads/
sudo chown -R inventory:inventory /opt/inventory/server-data
sudo systemctl start inventory
```

## Git

- `main` = this Pi's tree (adopted Dec 2026).
- `github-main-backup` = the Nov 2 development line (delete boxes, purchase
  groups, eBay fixes) kept for reference; cherry-pick from it if wanted.
- Remote is SSH (`git@github.com:SammyBEEES/MyDemoApp.git`); the Pi's key is
  registered on GitHub. Committing and pushing from the Pi needs no prompts.

## Gotchas learned the hard way

- **CORS**: the API only allows origins in `PROXY_ALLOWED_ORIGINS`
  (`/etc/systemd/system/inventory.service.d/cors.conf`). Defaults to localhost
  origins; LAN/tailnet web clients need their origin added.
- **Browsers refuse camera access over plain HTTP** except on `localhost`.
  Barcode scanning in the web build needs HTTPS (see `tailscale serve`).
- **MagicDNS names can fail to resolve on Android**; prefer the raw `100.x` IP
  in the app.
- **`fs.protected_regular=2`**: root cannot overwrite files in `/tmp` owned by
  another user. Use `mktemp` in scripts that run as root.
- **`git add -A` before the `.gitignore` update would have committed
  `server-data/`** (a live database). `server-data/`, `*.db*`, and `backups/` are
  now ignored — keep them that way.
- Metro is memory-hungry (~1 GB). The Pi has 3.8 GB total; don't run heavy
  builds alongside it.

## Known gaps

- No UPS: an unclean power cut is the main risk to the SQLite database.
- Backups reach the PC only while it is on and logged in; the Pi queues
  undelivered archives and retries hourly.
- The browser experience is secondary to the phone app; some native modules
  (camera) behave differently or not at all on web.
