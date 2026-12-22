#!/bin/bash
# Настройка своего сервера (Ubuntu 22/24) для «Склада»: сайт + посредник к Supabase (/sb/), HTTPS, автообновление.
# Файлы сайта сервер берёт прямо из приватного GitHub по HTTPS (ключ доступа только на чтение,
# хранится на сервере в /root/.git-credentials; SSH до GitHub у хостинга закрыт).
# Первый запуск — спросит ключ. Повторный запуск безопасен:  bash /var/www/sklad2/server/setup.sh
# Сменить ключ (истёк срок):  sklad2-token
# Свой домен (запись A → IP сервера уже сделана):  bash /var/www/sklad2/server/setup.sh новый-домен.ru z53716.adman.cloud
#   (первый — основной, остальные тоже работают; список запоминается в /etc/sklad2-domains)
set -e
trap 'echo; echo "ОШИБКА на строке $LINENO: $BASH_COMMAND"; echo "Пришлите этот экран."' ERR
# домены: из аргументов (и запомнить), иначе — запомненные, иначе — бесплатный от хостинга
if [ "$#" -gt 0 ]; then echo "$*" > /etc/sklad2-domains; fi
DOMAINS=$(cat /etc/sklad2-domains 2>/dev/null || echo "z53716.adman.cloud")
DOMAIN=${DOMAINS%% *}
SUPA="okgzagezzeeglkyrwbzv.supabase.co"
REPO="https://github.com/Glebink/Sklad2.git"
DIR=/var/www/sklad2

echo "== 1/5 Пакеты"
export DEBIAN_FRONTEND=noninteractive
if ! dpkg -s nginx certbot python3-certbot-nginx git >/dev/null 2>&1; then
  # Ubuntu может в это время сама ставить обновления — ждём, пока освободит установщик (до 15 минут)
  for i in $(seq 1 180); do
    fuser /var/lib/apt/lists/lock /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock >/dev/null 2>&1 || break
    [ "$i" = 1 ] && echo "Система ставит обновления — жду, пока закончит..."
    sleep 5
  done
  apt-get -o DPkg::Lock::Timeout=300 update -qq
  apt-get -o DPkg::Lock::Timeout=300 install -y -qq nginx certbot python3-certbot-nginx git >/dev/null
fi

echo "== 2/5 Доступ к GitHub"
# команда смены ключа: спрашивает ключ (ввод не виден), проверяет и сохраняет
cat > /usr/local/bin/sklad2-token <<'TOKEN'
#!/bin/bash
REPO="https://github.com/Glebink/Sklad2.git"
git config --global credential.helper store
while true; do
  printf "Вставьте ключ GitHub (github_pat_...) правой кнопкой мыши и нажмите Enter (символы не видны): "
  read -rs T < /dev/tty; echo
  T=$(printf "%s" "$T" | tr -d "[:space:]")
  [ -z "$T" ] && continue
  umask 077
  printf "https://git:%s@github.com\n" "$T" > /root/.git-credentials
  if GIT_TERMINAL_PROMPT=0 git ls-remote "$REPO" >/dev/null 2>&1; then echo "Ключ подходит."; break; fi
  echo "Ключ не подошёл (неверный, истёк или нет доступа к Sklad2). Попробуйте ещё раз."
done
TOKEN
chmod 755 /usr/local/bin/sklad2-token
git config --global credential.helper store
if ! GIT_TERMINAL_PROMPT=0 git ls-remote "$REPO" >/dev/null 2>&1; then /usr/local/bin/sklad2-token; fi

echo "== 3/5 Файлы сайта"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull -q --ff-only
else
  rm -rf "$DIR.new"
  GIT_TERMINAL_PROMPT=0 git clone -q "$REPO" "$DIR.new"
  rm -rf "$DIR.old"; [ -d "$DIR" ] && mv "$DIR" "$DIR.old"
  mv "$DIR.new" "$DIR"; rm -rf "$DIR.old"
fi
# Надёжное автообновление: отдельный скрипт, журнал, блокировка и ротация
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

echo "== 4/5 nginx"
cat > /etc/nginx/sites-available/sklad2 <<NGINX
map \$http_upgrade \$sklad2_conn { default upgrade; '' close; }
server {
  listen 80;
  server_name $DOMAINS;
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
# каждый домен должен уже указывать на этот сервер (запись A), иначе сертификат не выдадут
# внешний IP сервера — по бесплатному домену хостинга (сервер может быть за NAT), иначе — адрес сетевой карты
MYIP=$(getent ahostsv4 z53716.adman.cloud | awk 'NR==1{print $1}')
[ -n "$MYIP" ] || MYIP=$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')
for d in $DOMAINS; do
  IP=$(getent ahostsv4 "$d" | awk 'NR==1{print $1}')
  if [ "$IP" != "$MYIP" ]; then
    echo "Домен $d указывает на «${IP:-никуда}», а сервер — $MYIP. Пропишите у регистратора запись A: $d → $MYIP,"
    echo "подождите 15–60 минут и запустите команду ещё раз."; exit 1
  fi
done
CERTD=""; for d in $DOMAINS; do CERTD="$CERTD -d $d"; done
certbot --nginx --cert-name sklad2 --expand $CERTD --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring -q
systemctl reload nginx

echo
echo "Готово: https://$DOMAIN/"
echo "Проверка посредника (ожидается 401):"
curl -s -o /dev/null -w "%{http_code}\n" "https://$DOMAIN/sb/rest/v1/" || true
