#!/bin/bash
# Проверка из deploy.yml: тег релиза на первой линии истории main (#217).
#
# GitHub Actions исполняет шаги `run:` как `bash --noprofile --norc -eo pipefail`.
# Конвейер «git rev-list | grep -qx» под pipefail ломается так: найдя SHA,
# grep -q мгновенно выходит с кодом 0 и закрывает читающий конец канала;
# git rev-list продолжает писать, получает SIGPIPE (код 141) — и весь
# конвейер считается упавшим, хотя тег валиден. Молния бьёт, когда вывод
# rev-list не влезает в буфер канала: чем длиннее история main, тем вернее.
#
# Здесь проверка гоняется на синтетической истории > 2000 коммитов (> 64 КБ
# вывода). Команда проверки скопирована из deploy.yml дословно — меняется
# она в workflow, меняется и здесь.
#
# Нужны bash и git. Запуск — `bash deploy/test/release-line.test.sh`;
# в CI — job в workflow deploy-scripts.yml.
set -euo pipefail

repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT

passed=0
ok() { passed=$((passed + 1)); echo "  ✓ $1"; }
fail() { echo "  ✗ $1" >&2; exit 1; }

echo "История main"
git init -q -b main "$repo"
cd "$repo"
git config user.email test@rubik.local
git config user.name "Release Line Test"
for _ in $(seq 1 2100); do git commit -q --allow-empty -m commit; done
git update-ref refs/remotes/origin/main refs/heads/main
sha_tip=$(git rev-parse HEAD)
sha_deep=$(git rev-parse "HEAD~1500^{commit}")

bytes=$(git rev-list --first-parent origin/main | wc -c)
((bytes > 65536)) || fail "вывод rev-list — $bytes байт, канал не переполнится"
ok "коммитов $(git rev-list --first-parent origin/main | wc -l), вывод $bytes байт (> 64 КБ)"

# Ответвление, не входящее в первую линию main.
git checkout -qb side
git commit -q --allow-empty -m side
sha_side=$(git rev-parse HEAD)

# — команда шага «Resolve release tag» из deploy.yml, дословно —
on_first_parent() {
  local SHA="$1"
  if ! grep -qx "$SHA" <(git rev-list --first-parent origin/main); then
    return 1
  fi
  return 0
}

echo "Проверка тега"
on_first_parent "$sha_tip" || fail "релиз с верхушки main отвергнут"
ok "релиз с верхушки main принят"

on_first_parent "$sha_deep" || fail "релиз из глубины истории отвергнут"
ok "релиз из глубины истории принят"

if on_first_parent "$sha_side"; then fail "коммит вне первой линии принят"; fi
ok "коммит вне первой линии отвергнут"

if on_first_parent "$(printf 'f%.0s' {1..40})"; then fail "несуществующий SHA принят"; fi
ok "несуществующий SHA отвергнут"

echo "Пройдено проверок: $passed"
