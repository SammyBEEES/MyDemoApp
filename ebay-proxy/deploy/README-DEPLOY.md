# Deploy on the Orange Pi 5 Plus

This installs the inventory API and eBay proxy as one systemd service.

## What it assumes

- Armbian **Minimal** (or another headless 64-bit Linux) on the Orange Pi 5 Plus.
- Node 22+ (the installer installs Node 24 if needed).
- The LaCie SSD mounted at `/mnt/inventory-data`.
- `/mnt/inventory-data/server-data` is the data folder.
- The machine's hostname is `inventory` (recommended).

## 1. Mount the SSD

```bash
lsblk -f
```

Format it once (this erases the drive):

```bash
sudo parted /dev/sdX mklabel gpt
sudo parted /dev/sdX mkpart primary ext4 0% 100%
sudo mkfs.ext4 -L inventory-data /dev/sdX1
sudo mkdir -p /mnt/inventory-data
sudo blkid /dev/sdX1
```

Add to `/etc/fstab` using the UUID:

```text
UUID=YOUR-UUID /mnt/inventory-data ext4 defaults,noatime 0 2
```

Then:

```bash
sudo systemctl daemon-reload
sudo mount -a
sudo mkdir -p /mnt/inventory-data/server-data
df -h /mnt/inventory-data
```

## 2. Tailscale (recommended)

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

Sign in and enable MagicDNS. The server will be reachable as
`http://inventory:4000` from any device on your tailnet.

## 3. Copy this folder to the board

From Windows (adjust user/host):

```powershell
scp -r ebay-proxy inventory@orangepi:/home/inventory/
```

Or use `rsync` if you prefer.

## 4. Install

On the Orange Pi:

```bash
cd ~/ebay-proxy
sudo ./deploy/install.sh
```

The installer:

- installs Node 24 if needed,
- creates the `inventory` service user,
- copies the app to `/opt/inventory`,
- installs dependencies,
- creates the systemd service,
- starts it on port 4000,
- allows port 4000 on the LAN and Tailscale,
- prints the server URL and API key.

## 5. App connection

In the app's server setup screen enter:

- LAN: `http://inventory.local:4000`
- Tailscale: `http://inventory:4000`
- API key: printed by the installer

## 6. Service commands

```bash
sudo systemctl status inventory
sudo journalctl -u inventory -f
sudo systemctl restart inventory
```

## 7. Updates

Copy the new files, then:

```bash
sudo ./deploy/install.sh
```

The installer restarts the service and keeps the existing data and `.env`.

## 8. Backups

The installer does not schedule backups. Run:

```bash
sudo BACKUP_DIR=/mnt/your-backup-drive ./deploy/backup.sh
```

Add a cron entry:

```cron
0 3 * * * /opt/inventory/deploy/backup.sh >> /var/log/inventory-backup.log 2>&1
```

Use a **different physical drive or a network location** for `BACKUP_DIR`.
Backing up to the same SSD does not protect you if it fails.

## 9. eBay

To use eBay features, create `/opt/inventory/.env`:

```bash
cp /opt/inventory/.env.example /opt/inventory/.env
sudo nano /opt/inventory/.env
```

Set `EBAY_AUTH_TOKEN`, then `sudo systemctl restart inventory`.

Inventory sync works with or without eBay configured.
