#!/bin/bash
# Забирает файлы сайта с Cloudflare Pages (sklad2.pages.dev) по списку site-files.txt (sha1 + путь):
# скачиваются только изменившиеся, каждый проверяется по сумме. Запускается раз в 2 минуты (cron).
SRC="${SRC:-https://sklad2.pages.dev}"
DIR="${DIR:-/var/www/sklad2}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$DIR"
curl -fsSL -m 30 "$SRC/site-files.txt?t=$(date +%s)" -o "$TMP/list" || exit 1
n=0
while read -r h f; do
  [ -z "$f" ] && continue
  case "$f" in /*|*..*) continue ;; esac
  if [ -f "$DIR/$f" ] && [ "$(sha1sum < "$DIR/$f" | cut -c1-40)" = "$h" ]; then continue; fi
  if curl -fsSL -m 60 "$SRC/$f?t=$h" -o "$TMP/file" && [ "$(sha1sum < "$TMP/file" | cut -c1-40)" = "$h" ]; then
    mkdir -p "$DIR/$(dirname "$f")"
    mv "$TMP/file" "$DIR/$f"
    chmod 644 "$DIR/$f"
    n=$((n + 1))
  else
    echo "не скачался: $f" >&2
  fi
done < "$TMP/list"
[ "$n" -gt 0 ] && echo "обновлено файлов: $n"
exit 0
