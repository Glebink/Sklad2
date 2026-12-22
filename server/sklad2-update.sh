#!/bin/bash
# Sklad2: безопасное fast-forward обновление main с журналом.
set -u

DIR="/var/www/sklad2"
LOG="/var/log/sklad2-pull.log"
LOCK="/run/lock/sklad2-update.lock"

umask 022
mkdir -p /var/log /run/lock
exec >>"$LOG" 2>&1

printf '\n[%s] START\n' "$(date --iso-8601=seconds)"

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "SKIP: предыдущий запуск ещё выполняется."
  exit 0
fi

fail() {
  echo "ERROR: $*"
  exit 1
}

[ -d "$DIR/.git" ] || fail "Git-репозиторий не найден: $DIR"

branch="$(git -C "$DIR" branch --show-current 2>&1)" || fail "Не удалось определить ветку: $branch"
[ "$branch" = "main" ] || fail "Ожидалась ветка main, обнаружена: $branch"

GIT_TERMINAL_PROMPT=0 timeout 90s git -C "$DIR" fetch --quiet origin +refs/heads/main:refs/remotes/origin/main \
  || fail "git fetch завершился ошибкой (проверьте GitHub token, сеть и доступ к репозиторию)."

local_sha="$(git -C "$DIR" rev-parse HEAD 2>&1)" || fail "Не удалось определить локальный коммит: $local_sha"
remote_sha="$(git -C "$DIR" rev-parse refs/remotes/origin/main 2>&1)" || fail "Не удалось определить origin/main: $remote_sha"

if [ "$local_sha" = "$remote_sha" ]; then
  echo "OK: сервер уже актуален ($local_sha)."
  exit 0
fi

if git -C "$DIR" merge-base --is-ancestor "$local_sha" "$remote_sha"; then
  git -C "$DIR" merge --ff-only --quiet refs/remotes/origin/main \
    || fail "Fast-forward не выполнен. Возможны локальные изменения или конфликт."
else
  fail "Ветки разошлись: server=$local_sha, origin/main=$remote_sha. Автоматическое перезаписывание запрещено."
fi

actual_sha="$(git -C "$DIR" rev-parse HEAD 2>&1)" || fail "Не удалось проверить результат: $actual_sha"
[ "$actual_sha" = "$remote_sha" ] || fail "После обновления SHA не совпадают: server=$actual_sha, origin/main=$remote_sha"

printf 'UPDATED: %s -> %s\n' "$local_sha" "$actual_sha"
