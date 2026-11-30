#!/bin/bash
# Настройка своего сервера (Ubuntu 22/24) для «Склада»: сайт + посредник к Supabase (/sb/), HTTPS, автообновление.
# Запуск (от root):  curl -sSL https://sklad2.pages.dev/server/setup.sh | bash
# Файлы сайта сервер забирает с Cloudflare Pages (sklad2.pages.dev, собирается из GitHub) по списку
# site-files.txt — GitHub с сервера не нужен (SSH до него у хостинга закрыт).
# Повторный запуск ничего не ломает: можно запускать сколько угодно раз.
set -e
trap 'echo; echo "ОШИБКА на строке $LINENO: $BASH_COMMAND"; echo "Пришлите этот экран."' ERR
DOMAIN="${DOMAIN:-z53716.adman.cloud}"
SUPA="okgzagezzeeglkyrwbzv.supabase.co"
DIR=/var/www/sklad2

echo "== 1/5 Пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx certbot python3-certbot-nginx >/dev/null

echo "== 2/5 Обновление сайта с sklad2.pages.dev"
curl -fsSL "https://sklad2.pages.dev/server/sync.sh?t=$(date +%s)" -o /usr/local/bin/sklad2-sync
chmod 755 /usr/local/bin/sklad2-sync
# автообновление раз в 2 минуты
echo "*/2 * * * * root /usr/local/bin/sklad2-sync >/dev/null 2>&1" > /etc/cron.d/sklad2-sync
rm -f /etc/cron.d/sklad2-pull

echo "== 3/5 Файлы сайта"
/usr/local/bin/sklad2-sync
[ -f "$DIR/index.html" ] || { echo "Файлы сайта не скачались. Пришлите этот экран."; exit 1; }

echo "== 4/5 nginx"
cat > /etc/nginx/sites-available/sklad2 <<NGINX
map \$http_upgrade \$sklad2_conn { default upgrade; '' close; }
server {
  listen 80;
  server_name $DOMAIN;
  root $DIR;
  index index.html;
  # служебное не отдаём
  location ~ ^/(\.git|tests|server|NOTES\.md|stamp\.sh|site-files\.txt) { return 404; }
  # посредник к Supabase: данные, вход, файлы, мгновенные обновления (websocket)
  location ^~ /sb/ {
    proxy_pass https://$SUPA/;
    proxy_http_version 1.1;
    proxy_set_header Host $SUPA;
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection \$sklad2_conn;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_ssl_server_name on;
    proxy_ssl_name $SUPA;
    proxy_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 60m;
  }
  # страницы и service worker — всегда сверять с сервером (css/js — с метками ?v=)
  location ~ (\.html|/|sw\.js|manifest\.json)$ { add_header Cache-Control "no-cache"; try_files \$uri \$uri/ =404; }
  location / { try_files \$uri \$uri/ =404; }
}
NGINX
ln -sf /etc/nginx/sites-available/sklad2 /etc/nginx/sites-enabled/sklad2
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl reload nginx || systemctl restart nginx

echo "== 5/5 HTTPS"
# каждый запуск: сертификат есть — только вписывается в настройки nginx (их переписал шаг 4)
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring -q
systemctl reload nginx

echo
echo "Готово: https://$DOMAIN/"
echo "Проверка посредника (ожидается 401):"
curl -s -o /dev/null -w "%{http_code}\n" "https://$DOMAIN/sb/rest/v1/" || true
