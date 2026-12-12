#!/bin/bash
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
script="$here/rubik-cube-backup"
work=$(mktemp -d)
source="rubik-cube-snapshot-test-$$"
export BACKUP_TEST_SOURCE="$source"

cleanup() {
  command docker rm -f -v "$source" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

source_psql() {
  command docker exec -i "$BACKUP_TEST_SOURCE" psql -X -qAt -U source -d source -v ON_ERROR_STOP=1 "$@"
}

insert_solve() {
  source_psql -c 'INSERT INTO "Solve" VALUES (1001)' </dev/null
}

# Используем настоящую тестовую базу без установленного проекта. Записи
# вставляются между командами детерминированно, без гонки за моментом снимка.
docker() {
  if [[ "$1" == compose ]]; then
    while [[ "$1" != exec ]]; do shift; done
    shift 3
    case "$3" in
      'exec psql '*)
        if [[ "$BACKUP_TEST_MODE" == race ]]; then
          local first_query
          IFS= read -r first_query || return
          if [[ "$first_query" == BEGIN* ]]; then insert_solve || return; fi
          { printf '%s\n' "$first_query"; cat; } | command docker exec -i "$BACKUP_TEST_SOURCE" "$@"
        else
          command docker exec -i "$BACKUP_TEST_SOURCE" "$@"
        fi
        ;;
      'exec pg_dump '*)
        if [[ "$BACKUP_TEST_MODE" == corrupt ]]; then
          printf 'invalid dump\n'
          return
        fi
        if [[ "$BACKUP_TEST_MODE" == race && "$3" != *'--snapshot='* ]]; then
          insert_solve || return
        fi
        command docker exec -i "$BACKUP_TEST_SOURCE" "$@" || return
        if [[ "$BACKUP_TEST_MODE" == race ]]; then
          source_psql -c 'DELETE FROM "Solve" WHERE id = 1' </dev/null >&2
        fi
        ;;
      *) return 1 ;;
    esac
  elif [[ "$BACKUP_TEST_MODE" == missing-row && "$*" == 'exec -i rubik-cube-backup-check-'*' pg_restore '* ]]; then
    command docker "$@" || return
    command docker exec "$3" psql -q -U check -d check -v ON_ERROR_STOP=1 \
      -c 'DELETE FROM "Solve" WHERE id = (SELECT min(id) FROM "Solve")'
  else
    command docker "$@"
  fi
}
export -f docker source_psql insert_solve

run_backup() {
  RUBIK_DIR="$work" BACKUP_ROOT="$work/backups" BACKUP_OUTGOING="$work/outgoing" \
    BACKUP_GROUP="$(id -gn)" BACKUP_TEST_MODE="$1" bash "$script"
}

fail() { echo "$*" >&2; exit 1; }

command docker run -d --name "$source" --network none \
  -e POSTGRES_USER=source -e POSTGRES_DB=source -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do
  if command docker exec "$source" pg_isready -q -h 127.0.0.1 -U source -d source; then break; fi
  sleep 1
done
source_psql <<'SQL'
CREATE TABLE "Solve" (id integer PRIMARY KEY);
INSERT INTO "Solve" SELECT generate_series(1, 1000);
CREATE DATABASE archived;
SQL
age-keygen 2>/dev/null | age-keygen -y > "$work/backup-recipients.txt"

run_backup race
[[ "$(source_psql -c 'SELECT count(*) FROM "Solve"')" == 1000 ]] \
  || fail "Живая база после вытеснения должна содержать 1000 сборок"
dumps=("$work"/backups/rubik-cube-*.dump)
[[ "${#dumps[@]}" == 1 && -f "${dumps[0]}" ]] || fail "Должна быть опубликована одна копия"
command docker exec -i "$source" pg_restore -U source -d archived --exit-on-error < "${dumps[0]}"
[[ "$(source_psql -d archived -c 'SELECT count(*) FROM "Solve"')" == 1001 ]] \
  || fail "В восстановленном снимке должна быть 1001 сборка"
echo "Снимок с 1001 сборкой принят при 1000 сборок в живой базе"

published=$(sha256sum "${dumps[0]}" "$work/outgoing/latest.dump.age" "$work/outgoing/latest.stamp")
sleep 1
for mode in corrupt missing-row; do
  if run_backup "$mode" > "$work/rejected" 2>&1; then fail "Ошибочная копия принята ($mode)"; fi
  case "$mode" in
    corrupt) expected='pg_restore: error:' ;;
    missing-row) expected='Копия не совпала с базой' ;;
  esac
  grep -qF "$expected" "$work/rejected" || { cat "$work/rejected" >&2; fail "Неверная причина отказа ($mode)"; }
  current=("$work"/backups/rubik-cube-*.dump)
  [[ "${#current[@]}" == 1 && "$(sha256sum "${current[0]}" "$work/outgoing/latest.dump.age" \
    "$work/outgoing/latest.stamp")" == "$published" ]] || fail "Прежняя копия изменилась ($mode)"
  echo "Ошибочная копия отклонена, предыдущая сохранена ($mode)"
done
