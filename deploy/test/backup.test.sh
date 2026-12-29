#!/bin/bash
# Проверка deploy/rubik-cube-backup и rubik-cube-backup-ssh на одноразовом
# стенде (#109).
#
# Нужно то же, что на сервере: Docker с compose, bash, age, GNU coreutils и
# findutils, flock. Запуск — `bash deploy/test/backup.test.sh`; в CI — job
# в workflow deploy-scripts.yml.
#
# Стенд — настоящий deploy/docker-compose.prod.yml, но под своим именем
# проекта: у прод-файла `name: rubik-cube`, и без подмены тест сел бы на
# локальный том rubik-cube_pgdata, а уборка его удалила бы.
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
script="$here/rubik-cube-backup"
ssh_script="$here/rubik-cube-backup-ssh"
project="rubik-cube-backup-test-$$"
work=$(mktemp -d)
app="$work/app"
backups="$work/backups"
outgoing="$work/outgoing"

compose() {
  docker compose -p "$project" --project-directory "$app" -f "$app/docker-compose.yml" \
    --env-file "$app/.env" --env-file "$app/image.env" "$@"
}

cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

passed=0
ok() { passed=$((passed + 1)); echo "  ✓ $1"; }
fail() { echo "  ✗ $1" >&2; exit 1; }

run_backup() {
  RUBIK_DIR="$app" BACKUP_ROOT="$backups" BACKUP_OUTGOING="$outgoing" \
    BACKUP_GROUP="$(id -gn)" BACKUP_KEEP=3 "$@" "$script"
}

dumps() { find "$backups" -maxdepth 1 -name 'rubik-cube-*.dump' -printf '%f\n' | sort; }

leftovers() {
  find "$backups" "$outgoing" -mindepth 1 -name '.*' 2>/dev/null | grep . && return 0
  docker ps -a --format '{{.Names}}' | grep '^rubik-cube-backup-check-' && return 0
  return 1
}

echo "Стенд"
mkdir -p "$app"
sed "s/^name: rubik-cube\$/name: $project/" "$here/docker-compose.prod.yml" > "$app/docker-compose.yml"
grep -q "^name: $project\$" "$app/docker-compose.yml" || fail "имя проекта не подменилось"
cat > "$app/.env" <<'EOF'
POSTGRES_USER=rubik
POSTGRES_PASSWORD=test-only
POSTGRES_DB=rubik
DATABASE_URL=postgresql://rubik:test-only@db:5432/rubik
AUTH_URL=http://localhost
AUTH_SECRET=test-only
EOF
echo "IMAGE_TAG=test" > "$app/image.env"
age-keygen -o "$work/key.txt" 2>/dev/null
age-keygen -y "$work/key.txt" > "$app/backup-recipients.txt"

compose up -d --wait db >/dev/null 2>&1
compose exec -T db psql -q -U rubik -d rubik -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE "User" (id text PRIMARY KEY, email text NOT NULL);
CREATE TABLE "Solve" (id serial PRIMARY KEY, "userId" text REFERENCES "User"(id), "timeMs" integer);
INSERT INTO "User" SELECT 'u' || g, 'u' || g || '@test' FROM generate_series(1, 25) g;
INSERT INTO "Solve" ("userId", "timeMs") SELECT 'u' || (g % 25 + 1), g * 10 FROM generate_series(1, 500) g;
SQL
ok "база поднята, 25 + 500 строк"

echo "Копия"
run_backup
[[ $(dumps | wc -l) -eq 1 ]] || fail "ожидался один дамп, есть: $(dumps)"
dump="$backups/$(dumps)"
stamp=$(cat "$outgoing/latest.stamp")
[[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || fail "метка не того вида: $stamp"
[[ "$(basename "$dump")" == "rubik-cube-$stamp.dump" ]] || fail "метка $stamp не совпала с дампом $dump"
ok "дамп и метка $stamp"

[[ $(stat -c %a "$dump") == 600 ]] || fail "дамп доступен не только владельцу: $(stat -c %a "$dump")"
[[ $(stat -c %a "$outgoing/latest.dump.age") == 640 ]] || fail "права на забор: $(stat -c %a "$outgoing/latest.dump.age")"
ok "права: дамп 600, на забор 640"

[[ "$(head -c 21 "$outgoing/latest.dump.age")" == "age-encryption.org/v1" ]] || fail "на забор ушёл не файл age"
age -d -i "$work/key.txt" -o "$work/decrypted" "$outgoing/latest.dump.age"
cmp -s "$work/decrypted" "$dump" || fail "расшифрованная копия не совпала с дампом"
ok "копия на забор зашифрована и расшифровывается ключом владельца"

contents=$(compose exec -T db pg_restore --list < "$work/decrypted")
grep -q 'TABLE DATA public Solve' <<< "$contents" || fail "в копии нет данных Solve"
ok "в копии данные таблиц"

leftovers && fail "остались временные файлы или проверочный контейнер"
ok "временное убрано"

echo "Ротация"
for day in 01 02 03 04 05; do : > "$backups/rubik-cube-202001${day}T000000Z.dump"; done
sleep 1
run_backup >/dev/null
kept=$(dumps)
[[ $(wc -l <<< "$kept") -eq 3 ]] || fail "должно остаться три дампа, есть: $kept"
grep -q "rubik-cube-$stamp.dump" <<< "$kept" || fail "удалён свежий дамп"
grep -q 'rubik-cube-20200105T000000Z.dump' <<< "$kept" || fail "оставлен не самый новый из старых"
grep -q 'rubik-cube-20200101T000000Z.dump' <<< "$kept" && fail "старый дамп не удалён"
ok "остались три новейших: $(tr '\n' ' ' <<< "$kept")"

echo "Восстановление по README"
# Схема сверх копии: таблица «Later» с внешним ключом на «User» — ровно то,
# на чём восстановление по README ломалось целиком (#216).
compose exec -T db psql -q -U rubik -d rubik -v ON_ERROR_STOP=1 \
  -c 'DELETE FROM "Solve" WHERE id > 100' \
  -c 'CREATE TABLE "Later" (id serial PRIMARY KEY, "userId" text REFERENCES "User"(id))' \
  -c "INSERT INTO \"Later\" (\"userId\") VALUES ('u1')"
# Команда — та же, что в deploy/README.md, раздел «Восстановление»: схема public
# пересоздаётся с CASCADE в той же транзакции перед дампом, иначе pg_restore
# --clean не справляется с наросшей схемой (#216). pg_restore в режиме -f -
# к базе не подключается — клиент берётся из контейнера базы.
restore_from() {
  local file="$1"
  # Зеркало deploy/README.md: без проверки до пайпа DROP SCHEMA ушёл бы в psql
  # до открытия файла, а при сбое pg_restore чистый EOF закоммитил бы пустую
  # схему; вставка обрыва COPY и RAISE EXCEPTION срывают транзакцию (#216).
  test -r "$file" || return 1
  # shellcheck disable=SC2016
  { echo 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;';
    compose exec -T db pg_restore --no-owner --no-acl -f - < "$file" \
      || printf '\n\\.\nDO $$ BEGIN RAISE EXCEPTION '\''pg_restore failed'\''; END $$;\n'; } |
    compose exec -T db sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -v ON_ERROR_STOP=1 --single-transaction'
}
restore_from "$dump"
solves=$(compose exec -T db psql -U rubik -d rubik -At -c 'SELECT count(*) FROM "Solve"')
[[ "$solves" == 500 ]] || fail "после восстановления сборок $solves, а не 500"
# Таблицы схемы, наросшей после копии, в базе остаться не должно: без её
# удаления следующий prisma migrate deploy споткнулся бы о «already exists».
later=$(compose exec -T db psql -U rubik -d rubik -At -c \
  "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = 'Later'")
[[ "$later" == 0 ]] || fail 'после восстановления осталась таблица «Later» из новой схемы'
ok "старые данные вернулись из копии, таблица новой схемы удалена"

# Негативные восстановления (#216): сорванный restore обязан вернуть ненулевой
# код И оставить базу как была — маркерные 400 строк на месте, схема цела.
# Раньше DROP SCHEMA уходил в psql до открытия файла: при отсутствующем или
# битом дампе psql видела только DROP+CREATE и чистый EOF и коммитила пустую
# схему с кодом 0.
compose exec -T db psql -q -U rubik -d rubik -v ON_ERROR_STOP=1 \
  -c 'DELETE FROM "Solve" WHERE id > 400'
marker=$(compose exec -T db psql -U rubik -d rubik -At -c 'SELECT count(*) FROM "Solve"')
[[ "$marker" == 400 ]] || fail "маркер не выставлен: сборок $marker, а не 400"

if restore_from "$backups/rubik-cube-missing.dump" >/dev/null 2>&1; then
  fail "восстановление из несуществующего файла прошло успешно"
fi
solves=$(compose exec -T db psql -U rubik -d rubik -At -c 'SELECT count(*) FROM "Solve"') \
  || fail "после восстановления из несуществующего файла схема разрушена"
[[ "$solves" == "$marker" ]] || fail "после восстановления из несуществующего файла сборок $solves, а не $marker"
ok "восстановление из несуществующего файла отвергнуто, база как была ($marker строк)"

size=$(stat -c %s "$dump")
head -c $((size / 2)) "$dump" > "$work/truncated.dump"
if restore_from "$work/truncated.dump" >/dev/null 2>&1; then
  fail "восстановление из битого дампа прошло успешно"
fi
solves=$(compose exec -T db psql -U rubik -d rubik -At -c 'SELECT count(*) FROM "Solve"') \
  || fail "после восстановления из битого дампа схема разрушена"
[[ "$solves" == "$marker" ]] || fail "после восстановления из битого дампа сборок $solves, а не $marker"
ok "восстановление из битого дампа отвергнуто, база как была ($marker строк)"

# Отказы: копия не опубликована, прежняя на заборе не тронута, мусора нет.
published=$(sha256sum "$outgoing/latest.dump.age" "$outgoing/latest.stamp")
before=$(dumps)
untouched() {
  [[ "$(sha256sum "$outgoing/latest.dump.age" "$outgoing/latest.stamp")" == "$published" ]] \
    || fail "$1: копия на заборе подменена"
  [[ "$(dumps)" == "$before" ]] || fail "$1: набор дампов изменился"
  leftovers && fail "$1: остались временные файлы или проверочный контейнер"
  return 0
}

echo "Отказы"
sleep 1
if run_backup env BACKUP_CHECK_IMAGE=rubik-cube-backup-test/no-such-image:0 >/dev/null 2>&1; then
  fail "дамп без проверки восстановлением принят"
fi
untouched "без проверки"
ok "дамп, который не удалось проверить восстановлением, не сохранён"

mv "$app/backup-recipients.txt" "$work/recipients.bak"
if run_backup >/dev/null 2>&1; then fail "без открытого ключа копия сделана"; fi
mv "$work/recipients.bak" "$app/backup-recipients.txt"
untouched "без ключа"
ok "без открытого ключа — отказ"

flock -n "$backups" sleep 30 &
holder=$!
sleep 1
if run_backup >/dev/null 2>&1; then fail "второй запуск поверх идущего не отвергнут"; fi
kill "$holder"
wait "$holder" 2>/dev/null || true
# flock(1) из busybox fork-ит команду, а не подменяет себя: kill владельца
# не всегда догоняет sleep, и блокировка висела бы до конца его сна. Ждём
# фактического освобождения — следующие сценарии не зависят от реализации.
for _ in $(seq 1 40); do flock -n "$backups" true 2>/dev/null && break; sleep 1; done
flock -n "$backups" true 2>/dev/null || fail "блокировка $backups не освободилась"
untouched "параллельный запуск"
ok "параллельный запуск отвергнут"

compose stop db >/dev/null 2>&1
if run_backup >/dev/null 2>&1; then fail "при остановленной базе копия сделана"; fi
untouched "база остановлена"
ok "база остановлена — отказ, прежняя копия на месте"

echo "Прерывание"
# Сценарии ниже требуют живой базы, а предыдущий остановил её.
start_db() {
  compose start db >/dev/null 2>&1
  for _ in $(seq 1 60); do
    compose exec -T db pg_isready -q -U rubik -d rubik >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "база не поднялась заново"
}
start_db
ok "база поднята после остановки"

# SIGTERM/SIGINT (systemctl stop, перезагрузка, Ctrl-C) не должны оставлять на
# сервере проверочный контейнер и каталог .work-* с незашифрованным дампом (#219).
# Окно для сигнала даёт образ проверочной базы, который не поднимется: скрипт
# крутит цикл pg_isready целую минуту, и всё это время контейнер жив. Запуск —
# списком присваиваний и простой командой, а не через run_backup: только так
# $! оказывается процессом самого скрипта, а не подоболочкой.
# Сигнал — SIGTERM: фоновые задачи оболочки без управления заданиями получают
# SIGINT игнорируемым, и проверить его из теста так же, как systemd, нельзя.
check_running=""
RUBIK_DIR="$app" BACKUP_ROOT="$backups" BACKUP_OUTGOING="$outgoing" \
  BACKUP_GROUP="$(id -gn)" BACKUP_KEEP=3 BACKUP_CHECK_IMAGE=alpine:3.20 \
  "$script" >/dev/null 2>&1 &
backup_pid=$!
for _ in $(seq 1 120); do
  check_running=$(docker ps -a --format '{{.Names}}' | grep '^rubik-cube-backup-check-' || true)
  [[ -n "$check_running" ]] && break
  kill -0 "$backup_pid" 2>/dev/null || break
  sleep 1
done
kill -0 "$backup_pid" 2>/dev/null || fail "TERM: копия завершилась раньше, чем её удалось прервать"
[[ -n "$check_running" ]] || fail "TERM: проверочный контейнер не появился — прерывать нечего"
kill -TERM "$backup_pid"
code=0
wait "$backup_pid" || code=$?
[[ $code -eq 143 ]] || fail "TERM: код возврата $code, а не 143"
leftovers && fail "TERM: остались временные файлы или проверочный контейнер"
ok "TERM: код 143, проверочный контейнер и рабочий каталог убраны"

echo "Отказ шифрования"
# Сбой age, chgrp или chmod оставляет на заборе .latest.partial и
# .stamp.partial (#219). age здесь — заглушка: создала выходной файл и упала,
# как настоящая при нехватке места или испорченном списке получателей.
sleep 1
mkdir -p "$work/bin"
cat > "$work/bin/age" <<'FAKE'
#!/bin/bash
out="" prev=""
for a in "$@"; do [[ "$prev" == "-o" ]] && out=$a; prev=$a; done
[[ -n "$out" ]] && : > "$out"
exit 1
FAKE
chmod +x "$work/bin/age"
if run_backup env PATH="$work/bin:$PATH" >/dev/null 2>&1; then
  fail "копия опубликована при отказе шифрования"
fi
[[ "$(sha256sum "$outgoing/latest.dump.age" "$outgoing/latest.stamp")" == "$published" ]] \
  || fail "отказ шифрования: прежняя копия на заборе подменена"
leftovers && fail "отказ шифрования: остались частичные или временные файлы"
ok "при отказе шифрования .partial-файлы убраны, прежняя копия на заборе не тронута"

echo "Ключ забора"
for command in "" "bash" "latest now" "cat /etc/passwd" "stamp; id"; do
  code=0
  SSH_ORIGINAL_COMMAND="$command" "$ssh_script" >/dev/null 2>&1 || code=$?
  [[ $code -eq 2 ]] || fail "команда «$command» не отвергнута (код $code)"
done
ok "чужие команды отвергаются"

echo "Пройдено проверок: $passed"
