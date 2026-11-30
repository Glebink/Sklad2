#!/bin/bash
# Настройка своего сервера (Ubuntu 22/24) для «Склада»: сайт + посредник к Supabase (/sb/), HTTPS, автообновление.
# Запуск (от root):  curl -sSL https://raw.githubusercontent.com/Glebink/Sklad2/main/server/setup.sh | bash
# Создаёт ключ доступа к репозиторию, печатает его и ждёт (до 30 минут), пока ключ добавят в GitHub
# (репозиторий → Settings → Deploy keys, без права записи), затем продолжает сам.
# Повторный запуск ничего не ломает: можно запускать сколько угодно раз.
set -e
trap 'echo; echo "ОШИБКА на строке $LINENO: $BASH_COMMAND"; echo "Пришлите этот экран."' ERR
DOMAIN="${DOMAIN:-z53716.adman.cloud}"
SUPA="okgzagezzeeglkyrwbzv.supabase.co"
# GitHub по SSH через порт 443 (ssh.github.com): порт 22 у хостингов бывает закрыт
REPO="ssh://git@ssh.github.com:443/Glebink/Sklad2.git"
DIR=/var/www/sklad2
KEY=/root/.ssh/sklad2_deploy

echo "== 1/5 Пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx certbot python3-certbot-nginx git >/dev/null

echo "== 2/5 Ключ доступа к репозиторию"
mkdir -p /root/.ssh && chmod 700 /root/.ssh
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "sklad2-server" -f "$KEY"
ssh-keyscan -q -p 443 ssh.github.com >> /root/.ssh/known_hosts 2>/dev/null || true
sort -u -o /root/.ssh/known_hosts /root/.ssh/known_hosts
if ! grep -q "ssh.github.com" /root/.ssh/known_hosts; then
  echo "Сервер не может связаться с GitHub (ssh.github.com:443). Пришлите этот экран."; exit 1
fi
export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes"
if ! git ls-remote "$REPO" >/dev/null 2>&1; then
  echo
  echo "Ключ сервера (его надо добавить в GitHub: Sklad2 → Settings → Deploy keys, без права записи):"
  echo
  cat "$KEY.pub"
  echo
  echo "Жду, пока ключ добавят (до 30 минут)..."
  for i in $(seq 1 180); do
    sleep 10
    if git ls-remote "$REPO" >/dev/null 2>&1; then echo "Ключ принят."; break; fi
    [ "$i" = 180 ] && { echo "Ключ так и не добавлен — запустите команду ещё раз."; exit 1; }
  done
fi

echo "== 3/5 Файлы сайта"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull -q --ff-only; else git clone -q "$REPO" "$DIR"; fi
# автообновление раз в 2 минуты
cat > /etc/cron.d/sklad2-pull <<CRON
*/2 * * * * root cd $DIR && GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes" git pull -q --ff-only >/dev/null 2>&1
CRON

echo "== 4/5 nginx"
cat > /etc/nginx/sites-available/sklad2 <<NGINX
map \$http_upgrade \$sklad2_conn { default upgrade; '' close; }
server {
  listen 80;
  server_name $DOMAIN;
  root $DIR;
  index index.html;
  # служебное не отдаём
  location ~ ^/(\.git|tests|server|NOTES\.md|stamp\.sh) { return 404; }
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
