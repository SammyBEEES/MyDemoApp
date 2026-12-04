#!/usr/bin/env bash
set -euo pipefail

DISK="${DISK:-/dev/sda}"
PART="${DISK}1"
MOUNT_DIR="/mnt/inventory-data"
DATA_DIR="${MOUNT_DIR}/server-data"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo ./deploy/finish-disk.sh"
  exit 1
fi

if [[ ! -b "${PART}" ]]; then
  echo "ERROR: ${PART} does not exist."
  lsblk "${DISK}" 2>/dev/null || lsblk
  exit 1
fi

MODEL="$(lsblk -dno MODEL "${DISK}" 2>/dev/null || true)"
SIZE_BYTES="$(lsblk -bdno SIZE "${PART}" 2>/dev/null || echo 0)"

if [[ "${MODEL}" != *LaCie* ]]; then
  echo "Refusing: ${DISK} does not look like the LaCie (model: ${MODEL:-unknown})."
  exit 1
fi

if (( SIZE_BYTES < 900000000000 )); then
  echo "Refusing: ${PART} is only ${SIZE_BYTES} bytes; expected the full ~1 TB partition."
  lsblk "${DISK}"
  exit 1
fi

echo "Formatting ${PART} as ext4..."
umount -R "${MOUNT_DIR}" 2>/dev/null || true
umount "${PART}" 2>/dev/null || true
mkfs.ext4 -F -L inventory-data "${PART}"

mkdir -p "${MOUNT_DIR}"
UUID="$(blkid -s UUID -o value "${PART}")"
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
