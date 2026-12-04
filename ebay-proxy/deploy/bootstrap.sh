#!/usr/bin/env bash
set -euo pipefail

DISK="${DISK:-/dev/sda}"
MOUNT_DIR="/mnt/inventory-data"
DATA_DIR="${MOUNT_DIR}/server-data"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo ./deploy/bootstrap.sh"
  exit 1
fi

MODEL="$(lsblk -dno MODEL "${DISK}" 2>/dev/null || true)"
SIZE_BYTES="$(lsblk -bdno SIZE "${DISK}" 2>/dev/null || echo 0)"

if [[ "${MODEL}" != *LaCie* ]]; then
  echo "Refusing: ${DISK} does not look like the LaCie (model: ${MODEL:-unknown})."
  exit 1
fi

if (( SIZE_BYTES < 900000000000 || SIZE_BYTES > 1100000000000 )); then
  echo "Refusing: ${DISK} is not the expected ~1 TB size (${SIZE_BYTES} bytes)."
  exit 1
fi

if [[ "${1:-}" != "--yes" ]]; then
  echo "This will ERASE ${DISK} (${MODEL}, $(numfmt --to=iec "${SIZE_BYTES}"))."
  read -r -p "Type ERASE to continue: " answer
  [[ "${answer}" == "ERASE" ]] || { echo "Aborted."; exit 1; }
fi

echo "Installing disk tools..."
apt-get update
apt-get install -y parted e2fsprogs util-linux

echo "Unmounting anything on ${DISK}..."
umount -R "${MOUNT_DIR}" 2>/dev/null || true
for part in "${DISK}"*; do
  umount "${part}" 2>/dev/null || true
done

echo "Creating a single ext4 partition..."
wipefs -a "${DISK}"
parted -s "${DISK}" mklabel gpt
parted -s "${DISK}" mkpart primary ext4 0% 100%
partprobe "${DISK}" || true
udevadm settle

for attempt in $(seq 1 10); do
  if [[ -b "${DISK}1" ]]; then
    break
  fi
  sleep 1
done

if [[ ! -b "${DISK}1" ]]; then
  echo "Partition ${DISK}1 did not appear; retrying kernel re-read..."
  blockdev --rereadpt "${DISK}" 2>/dev/null || true
  partprobe "${DISK}" 2>/dev/null || true
  udevadm settle
  sleep 2
fi

if [[ ! -b "${DISK}1" ]]; then
  echo "ERROR: ${DISK}1 was not created."
  lsblk "${DISK}"
  exit 1
fi

mkfs.ext4 -F -L inventory-data "${DISK}1"

mkdir -p "${MOUNT_DIR}"
UUID="$(blkid -s UUID -o value "${DISK}1")"
sed -i "\|${MOUNT_DIR}|d" /etc/fstab
echo "UUID=${UUID} ${MOUNT_DIR} ext4 defaults,noatime 0 2" >> /etc/fstab
systemctl daemon-reload
mount "${MOUNT_DIR}"
mkdir -p "${DATA_DIR}"
chmod 750 "${MOUNT_DIR}"

echo "Mounted ${MOUNT_DIR}:"
df -h "${MOUNT_DIR}"

echo
echo "Installing the server..."
"${SCRIPT_DIR}/deploy/install.sh"
