#!/usr/bin/env bash
set -euo pipefail

PART="${PART:-/dev/sda1}"
MOUNT_DIR="/mnt/inventory-data"
DATA_DIR="${MOUNT_DIR}/server-data"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo ./deploy/continue-install.sh"
  exit 1
fi

if [[ ! -b "${PART}" ]]; then
  echo "ERROR: ${PART} does not exist."
  lsblk
  exit 1
fi

mkdir -p "${MOUNT_DIR}"

if ! mountpoint -q "${MOUNT_DIR}"; then
  echo "Mounting ${PART} at ${MOUNT_DIR}..."
  mount "${PART}" "${MOUNT_DIR}"
fi

echo "Mounted:"
df -h "${MOUNT_DIR}"

echo
echo "Running a 256 MB write test..."
dd if=/dev/zero of="${MOUNT_DIR}/.write-test" bs=1M count=256 conv=fsync
sync
rm -f "${MOUNT_DIR}/.write-test"
echo "Write test passed."

mkdir -p "${DATA_DIR}"
chmod 750 "${MOUNT_DIR}"

echo
echo "Installing the server..."
"${SCRIPT_DIR}/deploy/install.sh"
