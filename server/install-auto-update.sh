#!/bin/bash
set -euo pipefail

DIR="/var/www/sklad2"
[ -f "$DIR/server/sklad2-update.sh" ] || { echo "Не найден $DIR/server/sklad2-update.sh"; exit 1; }

install -m 755 "$DIR/server/sklad2-update.sh" /usr/local/sbin/sklad2-update
cat > /etc/cron.d/sklad2-pull <<'CRON'
*/2 * * * * root /usr/local/sbin/sklad2-update
CRON
chmod 644 /etc/cron.d/sklad2-pull

cat > /etc/logrotate.d/sklad2-pull <<'ROTATE'
/var/log/sklad2-pull.log {
  weekly
  rotate 8
  compress
  delaycompress
  missingok
  notifempty
  create 640 root adm
}
ROTATE

rm -f /etc/cron.d/sklad2-sync /usr/local/bin/sklad2-sync
echo "Автообновление установлено. Проверка журнала: tail -n 50 /var/log/sklad2-pull.log"
