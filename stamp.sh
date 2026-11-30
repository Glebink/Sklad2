#!/bin/sh
# Метка версии файлов в index.html (?v=…): браузер (особенно Safari) не возьмёт старый auth.js или код модуля из кэша.
# Запускать перед каждым коммитом, меняющим css/js.
V=$(date -u +%y%m%d%H%M)
sed -i -E "s#\?v=[0-9]+\"#?v=$V\"#g" uchet/index.html baza/index.html baza/view.html zakaz/index.html

# Список файлов сайта с контрольными суммами — по нему свой сервер (server/sync.sh) забирает обновления
# с sklad2.pages.dev. Служебное (тесты, заметки, настройка сервера) в список не входит.
git ls-files --cached --others --exclude-standard | grep -vE '^(tests/|server/|NOTES\.md$|stamp\.sh$|site-files\.txt$|\.)' | sort |
  while read -r f; do [ -f "$f" ] && printf '%s  %s\n' "$(sha1sum < "$f" | cut -c1-40)" "$f"; done > site-files.txt
