#!/usr/bin/env bash
set -euo pipefail

case "${1:-status}" in
  status)
    systemctl status inventory --no-pager
    ;;
  restart)
    sudo -n /usr/bin/systemctl restart inventory
    echo "Inventory server restarted."
    ;;
  logs)
    sudo -n /usr/bin/journalctl -u inventory -n 100 --no-pager
    ;;
  follow)
    sudo -n /usr/bin/journalctl -u inventory -f
    ;;
  backup)
    sudo -n /opt/inventory/deploy/backup-local.sh
    ;;
  key)
    sudo -n /usr/bin/cat /opt/inventory/server-data/config.json
    ;;
  url)
    echo "http://$(hostname -I | awk '{print $1}'):4000"
    ;;
  *)
    echo "Usage: inv {status|restart|logs|follow|backup|key|url}"
    exit 1
    ;;
esac
