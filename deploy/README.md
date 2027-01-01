# Деплой

Прод — https://rubik-cube.miskevich.ru/ на общем VPS, где живут и другие проекты. Отсюда главное правило выкладки: ничем не задеть соседей ([#87](https://github.com/pavelmiskevich/rubik-cube/issues/87)).

**Как идёт выкладка.** Выкладывается опубликованный релиз GitHub ([#106](https://github.com/pavelmiskevich/rubik-cube/issues/106)); вливание в `main` само ничего не выкладывает — его проверяет `ci.yml`. Выпустить версию:

```bash
gh release create v1.2.0 --target main --generate-notes
```

Тег — строго `vX.Y.Z` и на коммите из первой линии истории `main` (merge-коммите или прямом коммите в `main`); заметки релиза собираются из влитых PR. Единственный источник версии — тег: поле `"version"` в `package.json` и `package-lock.json` не используется и вручную не обновляется ([#133](https://github.com/pavelmiskevich/rubik-cube/issues/133)). Читателей у поля нет: что выкладывается, решает тег, а `Dockerfile` копирует `package.json` только ради кеша слоёв. Workflow `Deploy`:

1. `release` — проверяет тег и находит его коммит. Тег не того вида, коммит из ветки PR или с ветки не на первой линии `main` — отказ. Пре-релиз не выкладывается вовсе.
2. `verify` — линт, типы, юнит- и E2E-тесты, сборка — на коммите тега.
3. `publish` — собирает два образа и публикует в реестр контейнеров GitHub: `ghcr.io/pavelmiskevich/rubik-cube:<SHA>` и `:<тег>` (приложение) и `:migrate-<SHA>` (стадия `builder` с CLI Prisma — для миграций). Собирается в CI, а не на сервере: `next build` берёт 1,5–2 ГБ памяти.
4. `deploy` — ждёт подтверждения владельца (обязательный ревьюер окружения `production`), затем заходит по SSH и отдаёт одну команду `deploy <SHA>`. Окружение пускает только ветку `main` и теги `v*`.

**Что делает `deploy <SHA>` на сервере** (`rubik-cube-deploy`, [#121](https://github.com/pavelmiskevich/rubik-cube/issues/121)) — так, чтобы сбой любого шага оставлял работать прежнюю версию:

1. Скачивает оба образа. Образа нет — выход, стек не тронут.
2. Прогоняет миграции отдельным контейнером (`compose run --rm migrate`), пока работает старое приложение. Миграции упали — выход: приложение и `image.env` прежние. Что делать дальше — «Сбой миграции» ниже.
3. Записывает новый тег в `image.env` и пересоздаёт только приложение (`up -d --no-deps app`). Простой — секунды пересоздания контейнера, а не всё время миграций.
4. Ждёт 200 от `/api/health` до минуты; порт спрашивает у самого compose (`compose port app 3000`). Нет ответа — возвращает в `image.env` прежний тег, поднимает его и выходит с ошибкой; в журнале выкладки — логи несостоявшейся версии и итог отката.
5. Чистит образы проекта, кроме текущего и предыдущего. Повтор того же SHA не чистит ничего.

Две выкладки разом не идут: блокировка — на каталоге `/opt/rubik-cube`. Сценарии — успешная выкладка, повтор, упавшая миграция, неответившее приложение, откат на релиз без `/api/health`, отсутствующий образ, параллельный запуск — проверяет `deploy/test/deploy.test.sh` в workflow `Deploy scripts`.

**Сколько образов держать в реестре.** Публикация добавляет к каждому релизу три тега: `<тег>` и `<SHA>` приложения и `migrate-<SHA>` для миграций ([#133](https://github.com/pavelmiskevich/rubik-cube/issues/133)). Сервер при выкладке чистит только свои образы, реестр — нет, поэтому правило такое: держать три последних релиза целиком, но не меньше двух — по предыдущему делают откат, и его образы не удаляют ни при каких условиях. Чистка руками, раз в несколько релизов, токеном с правами на чтение и удаление пакетов (`read:packages`, `delete:packages`; у токена агента их нет намеренно):

```bash
# версии с id, тегами и датой (у версий реестра имя — дайджест, теги в metadata)
gh api "/user/packages/container/rubik-cube/versions?per_page=100" \
  --jq '.[] | "\(.id) \(.metadata.container.tags // []) \(.created_at)"'
# удалить одну версию по id — только у старых релизов, текущий и предыдущий не трогать
gh api -X DELETE "/user/packages/container/rubik-cube/versions/<id>"
```

Прежде чем удалять:

- свериться с `gh release list` (снять образ можно у версии, которая ещё считается живой);
- свериться с историей успешных выкладок (релиз из списка мог быть создан, но не выложен): `gh run list --workflow Deploy --status success` — и убедиться у нужного запуска, что job `deploy` действительно завершился со статусом `success`, а не `skipped` (при выключенном `DEPLOY_ENABLED` весь запуск всё равно получает общий статус `success`): `gh run view <run-id> --json jobs --jq '.jobs[] | "\(.name): \(.conclusion)"'`;
- свериться с фактическими образами на сервере: `image.env` хранит только текущий `IMAGE_TAG` — скрипт выкладки перезаписывает его одной этой строкой, предыдущий тег там не найти; оба образа, которые есть на сервере (текущий и предыдущий для отката), смотрят командой `docker images ghcr.io/pavelmiskevich/rubik-cube`.

**Повтор и откат** — `Run workflow` у workflow `Deploy` на ветке `main` с тегом нужной версии (`gh workflow run Deploy --ref main -f tag=v1.1.0`). Запуск с другой ветки отказывается. Проверки и сборка образов проходят заново — это минут десять до подтверждения; для срочного отката быстрее скрипт на сервере (ниже).

Выключатель — переменная репозитория `DEPLOY_ENABLED`: без неё идут только `release` и `verify`.

**Что на сервере** (эталоны — в этом каталоге):

| Где | Что | Владелец |
|---|---|---|
| `/opt/rubik-cube/docker-compose.yml` | копия `deploy/docker-compose.prod.yml` | root, 644 |
| `/opt/rubik-cube/.env` | секреты: `AUTH_SECRET`, `AUTH_URL`, `POSTGRES_*`, `DATABASE_URL` | root, 600 |
| `/opt/rubik-cube/image.env` | `IMAGE_TAG` — единственное, что меняет выкладка | root |
| `/usr/local/bin/rubik-cube-deploy` | скрипт выкладки | root, 755 |
| `/usr/local/bin/rubik-cube-deploy-ssh` | принудительная команда SSH-ключа | root, 755 |
| `/etc/sudoers.d/rubik-cube-deploy` | `sudo` только на скрипт выкладки | root, 440 |
| `/etc/caddy/Caddyfile` | блок сайта из `deploy/Caddyfile.site` | root |
| `/usr/local/bin/rubik-cube-backup` | резервная копия базы — раздел ниже | root, 755 |
| `/usr/local/bin/rubik-cube-backup-ssh` | принудительная команда ключа забора копий | root, 755 |
| `/etc/systemd/system/rubik-cube-backup.{service,timer}` | копия каждую ночь между 02:30 и 02:45 UTC | root, 644 |
| `/opt/rubik-cube/backup-recipients.txt` | открытый ключ age владельца — чем шифровать копию | root, 644 |
| `/var/backups/rubik-cube/` | 14 последних дампов, не зашифрованы | root, 700 |
| `/var/lib/rubik-cube-backup/` | последняя копия, зашифрованная, на забор | root:rubik-backup, 750 |

- **Пользователь `rubik-deploy`** — без пароля, без `sudo` (кроме скрипта выкладки) и без группы `docker`: она равносильна root и открыла бы чужие контейнеры. Его ключ в `authorized_keys` записан с `command="/usr/local/bin/rubik-cube-deploy-ssh",restrict` — принимается только `deploy <SHA>`, ни шелла, ни пробросов.
- **Compose-файл и `.env` из репозитория не подтягиваются.** Выкладка меняет только тег образа, поэтому изменение в репозитории не может само примонтировать в контейнер файловую систему хоста или открыть порт. Правку `deploy/docker-compose.prod.yml` или скриптов на сервер переносит администратор: скопировать файл, проверить (`docker compose config`, `bash -n`, `visudo -c -f`), затем выложить текущий SHA. Ужесточение эталона сторожит тест в репозитории — `python3 deploy/test/compose-hardening.test.py` (в CI на PR, которые трогают `deploy/`).
- **Изоляция:** проект `rubik-cube` со своей сетью и томом `rubik-cube_pgdata`; приложение слушает только `127.0.0.1:3030`, база не публикуется; у контейнеров потолок памяти (512 МБ приложение и миграции, 384 МБ база), процессора (1 ядро) и процессов (256) — потоку входов с тяжёлым хешем пароля не дать занять ядра соседей (#127); ротация логов. Минимальные привилегии: `cap_drop: ALL` и `no-new-privileges:true` у всех — базе ничего не возвращают, она стартует сразу пользователем `postgres` (каталог данных в образе и на серверном томе принадлежит ему); `read_only`-файловая система там, где запись не нужна, с tmpfs для необходимого: приложение — `/tmp` и кеш Next, база — `/tmp` и каталог сокета, миграции — `/tmp`. У приложения `healthcheck` и в compose (тот же `/api/health`, что в образе): на него опираются `docker compose up -d --wait` и `docker compose ps`. Потолок в одно ядро выбран на стенде, а не на глаз: под ним вход с корректным паролем — один проход bcrypt стоимости 12, а он однопоточный — занимает ~200 мс, HTML прогретой страницы единицы миллисекунд. То есть потолок режет только сумму параллельных входов, а не скорость одного. Скрипт чистит только образы этого проекта.
- **Веб-сервер общий.** Не задавайте `trusted_proxies` в блоке сайта. Сервер принимает соединения напрямую и отбрасывает присланный клиентом `X-Forwarded-For`. От этого зависит ограничение попыток входа по адресу клиента. Правка `Caddyfile`: резервная копия `Caddyfile.bak-<дата>`, правка, `caddy validate --config /etc/caddy/Caddyfile`, затем `systemctl reload caddy`. Заголовки безопасности, включая HSTS, отдаёт приложение, а не Caddy, — их правка в `next.config.mjs` и выкладывается релизом.
- **Сертификаты** — Let's Encrypt, их выпускает и продлевает Caddy. Срок жизни сокращается: 90 дней сейчас, 64 дня с 10 февраля 2027, 45 дней с 16 февраля 2028. Caddy продлевает, когда остаётся треть срока (при 45 днях — за 15), а начиная с версии 2.8 ещё и по сигналу удостоверяющего центра (ARI) — например, при массовом отзыве сертификатов. Поэтому на сервере нужен Caddy не старше 2.8: `caddy version`. Пакет из репозитория дистрибутива бывает старым (2.6) — тогда ставить из официального репозитория Caddy. Писем об истечении Let's Encrypt больше не шлёт; срок проверить снаружи — `echo | openssl s_client -connect rubik-cube.miskevich.ru:443 -servername rubik-cube.miskevich.ru 2>/dev/null | openssl x509 -noout -dates`.

**Откат.** Скрипт хранит текущий и предыдущий образы. Если новая версия не ответила, он откатывается на предыдущую сам (шаг 4 выше). Откатить вручную — например, если ошибка нашлась позже, — от администратора `sudo /usr/local/bin/rubik-cube-deploy <предыдущий SHA>` или `Run workflow` с тегом прежней версии. Миграции только вперёд: откат приложения не откатывает схему, поэтому миграции должны оставаться совместимыми с предыдущей версией.

**Сбой миграции.** Приложение продолжает работать на прежней версии, но миграция могла примениться частично. Состояние — в `/opt/rubik-cube` от root, образом той версии, что не выложилась:

```bash
IMAGE_TAG=<SHA> docker compose --env-file .env run --rm -T migrate npx prisma migrate status
```

Если миграция помечена как упавшая, следующая выкладка упрётся в неё. Разобрать, что успело примениться (`docker compose exec db psql …`), вернуть схему руками или довести миграцию, затем отметить её той же командой с `npx prisma migrate resolve --rolled-back <имя>` (или `--applied <имя>`, если довели) и выложить исправленный релиз. Перед ручной правкой схемы — свежая копия базы (раздел ниже).

**Секреты окружения `production`:** `SSH_HOST`, `SSH_PORT`, `SSH_USER`, `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS` (строка `known_hosts` сервера — ключ хоста закреплён).

## Слежение за доступностью

**`GET /api/health`** — 200 `ok`, если приложение за две секунды получило ответ базы на `SELECT 1`, иначе 503 `unavailable`; подробностей наружу не отдаёт, не кэшируется, под лимиты частоты не подведён. На него смотрят:

- `HEALTHCHECK` образа — контейнер `unhealthy`, когда база недоступна (`docker ps --format '{{.Names}} {{.Status}}'`);
- скрипт выкладки — выложенная версия должна ответить 200. Релизы `v1.0.3` и раньше этого адреса не знают и отвечают 404 — тогда скрипт проверяет `/`, и откат на них проходит;
- smoke-тест образа в CI;
- **workflow `Uptime`** — снаружи, примерно раз в 15 минут: `/` и `/api/health` (каждый до трёх попыток с паузой 20 секунд, чтобы перезапуск при выкладке не давал тревоги) и срок сертификата — не меньше семи дней. Скрипт — `deploy/uptime-check`, на сервер он не ставится; вручную: `bash deploy/uptime-check https://rubik-cube.miskevich.ru` или `gh workflow run Uptime`. Включается той же переменной `DEPLOY_ENABLED`.

Расписание GitHub неточное и частые запуски режет: в `cron` четыре в час, а на деле за 23–26 ноября 2026 их было девять — раз в 8–11 часов. После 60 дней без активности в репозитории расписание отключается вовсе. Это сигнал «сайт лежит полдня», а не мониторинг; после сбоя или выкладки — проверять вручную, `gh workflow run Uptime`.

**Пришло письмо об упавшем `Uptime`.** В логе запуска — какая проверка не прошла:

1. **Обе проверки с кодом 000** — сайт не отвечает вовсе. Проверить из другой сети (`curl -sI https://rubik-cube.miskevich.ru/`). Если лежит: на сервере `systemctl status caddy`, `docker ps -a --filter name=rubik-cube`, свободные память и диск (`free -m`, `df -h`). Соседний сайт тоже лежит — дело в сервере или Caddy, а не в приложении.
2. **502 на обеих** — Caddy жив, приложение нет: `docker compose ps` и `docker compose logs --tail=200 app` в `/opt/rubik-cube`. Перезапуск — `docker compose up -d`; если упало после выкладки — откат (выше).
3. **`/` — 200, `/api/health` — 503** — приложение не достаёт до базы: `docker compose ps db`, `docker compose logs --tail=200 db`, место на диске.
4. **Сертификат истекает** — Caddy не продлевает: `journalctl -u caddy --since "-2 days" | grep -i -E "renew|acme|error"`, версия `caddy version` (нужна не старше 2.8).
5. **Один красный запуск между зелёными** — скорее всего выкладка или сбой сети раннера. Повторить `gh workflow run Uptime`; повторился — разбирать по пунктам выше.

После восстановления — `gh workflow run Uptime` и убедиться, что запуск зелёный.

## Резервные копии базы

Каждую ночь ([#109](https://github.com/pavelmiskevich/rubik-cube/issues/109)):

1. **02:30–02:45 UTC, сервер** — таймер добавляет к 02:30 случайную задержку до 15 минут (`RandomizedDelaySec=15m`) и запускает `rubik-cube-backup`. Скрипт снимает `pg_dump` изнутри контейнера базы и восстанавливает его в одноразовый Postgres без сети, затем сверяет число строк каждой таблицы с тем же снимком, из которого снят дамп. Дамп, который не восстановился или не сошёлся, не сохраняется, запуск падает, а прежние копии остаются как были. Хранятся 14 последних дампов. Последний шифруется открытым ключом age владельца и выкладывается на забор.
2. **04:10 UTC, GitHub** — workflow `Backup` забирает зашифрованную копию ключом, который умеет только это, и хранит её артефактом `db-backup-<метка>` 90 дней. Он проверяет, что копии не больше 26 часов и что это файл age. Упавший запуск приходит владельцу письмом: значит, копии перестали делаться.

Закрытого ключа age нет ни на сервере, ни в GitHub. Потерять его — потерять все копии вне сервера, поэтому храните его в двух местах. Артефакты публичного репозитория может скачать любой вошедший на GitHub, но без ключа это шифротекст. Видны только размер и время копии.

Выключатель — переменная репозитория `BACKUP_ENABLED`: без неё workflow не делает ничего. Проверки скриптов — workflow `Deploy scripts` (shellcheck и `deploy/test/backup.test.sh` на одноразовом стенде), он запускается при правке `deploy/`.

### Установка (один раз)

**У себя** — два ключа:

```bash
# Ключ шифрования копий. Файл — в менеджер паролей и ещё в одно место;
# строка «Public key: age1…» — открытый ключ, его можно показывать.
age-keygen -o rubik-cube-backup.key

# SSH-ключ забора копий, без пароля: им ходит workflow.
ssh-keygen -t ed25519 -N '' -C rubik-cube-backup -f rubik-cube-backup-ssh
```

**На сервере**, от root (файлы — из этого каталога):

```bash
apt-get install -y age

install -m 755 rubik-cube-backup rubik-cube-backup-ssh /usr/local/bin/
install -m 644 rubik-cube-backup.service rubik-cube-backup.timer /etc/systemd/system/
printf '%s\n' 'age1…открытый ключ…' > /opt/rubik-cube/backup-recipients.txt
chmod 644 /opt/rubik-cube/backup-recipients.txt

# Пользователь забора: без пароля, без sudo, без группы docker. Shell нужен —
# через него sshd запускает принудительную команду, а restrict не даёт pty.
useradd --create-home --shell /bin/bash rubik-backup
install -d -m 700 -o rubik-backup -g rubik-backup ~rubik-backup/.ssh
printf 'command="/usr/local/bin/rubik-cube-backup-ssh",restrict %s\n' \
  "$(cat rubik-cube-backup-ssh.pub)" > ~rubik-backup/.ssh/authorized_keys
chown rubik-backup:rubik-backup ~rubik-backup/.ssh/authorized_keys
chmod 600 ~rubik-backup/.ssh/authorized_keys

# Первая копия руками — в журнале должно быть «восстановление проверено».
systemctl daemon-reload
systemctl start rubik-cube-backup
journalctl -u rubik-cube-backup -n 20 --no-pager
systemctl enable --now rubik-cube-backup.timer
```

**В GitHub** — окружение `backup` (ветка `main`, без ревьюера: забор идёт по расписанию):

```bash
gh secret set SSH_PRIVATE_KEY --env backup < rubik-cube-backup-ssh
gh secret set SSH_USER --env backup --body rubik-backup
# SSH_HOST, SSH_PORT, SSH_KNOWN_HOSTS — те же значения, что в окружении production.
gh secret set SSH_HOST --env backup
gh secret set SSH_PORT --env backup
gh secret set SSH_KNOWN_HOSTS --env backup
gh variable set BACKUP_ENABLED --body true
gh workflow run Backup
```

Проверить, что копия читается: скачать артефакт последнего запуска `Backup` и расшифровать — `age -d -i rubik-cube-backup.key -o check.dump rubik-cube-<метка>.dump.age`; `pg_restore --list check.dump` покажет таблицы.

Workflow по расписанию GitHub отключает после 60 дней без активности в репозитории и предупреждает об этом письмом — тогда включить снова кнопкой в Actions.

### Восстановление

Копия на сервере — `/var/backups/rubik-cube/rubik-cube-<метка>.dump`. Копия из артефакта расшифровывается у себя (`age -d -i rubik-cube-backup.key …`) и кладётся на сервер через `scp`. Дальше от root:

```bash
cd /opt/rubik-cube
dc() { docker compose --project-directory /opt/rubik-cube --env-file .env --env-file image.env "$@"; }

dc stop app
dump=/var/backups/rubik-cube/rubik-cube-<метка>.dump
# Схема public пересоздаётся с CASCADE в той же транзакции, что и дамп:
# pg_restore --clean удаляет только объекты из копии и без CASCADE (#216).
# Читаемость дампа проверяем ДО пайпа, а при сбое pg_restore вставляем в поток
# обрыв COPY и RAISE EXCEPTION: без этого DROP SCHEMA ушёл бы в psql до открытия
# файла, и при опечатке в пути или битом дампе psql закоммитила бы пустую схему
# по чистому EOF (#216).
test -r "$dump" &&
{ echo 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;';
  dc exec -T db pg_restore --no-owner --no-acl -f - < "$dump" \
    || printf '\n\\.\nDO $$ BEGIN RAISE EXCEPTION '\''pg_restore failed'\''; END $$;\n'; } |
  dc exec -T db sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -v ON_ERROR_STOP=1 --single-transaction' &&
dc start app
```

`--single-transaction`: восстановление либо проходит целиком, либо база остаётся как была —
и вместе с пересозданием схемы тоже целиком: либо база становится точной копией снимка,
либо прежней. Это держится на двух условиях выше: без проверки `test -r` до пайпа
опечатка в пути к дампу не дошла бы до `pg_restore`, но `DROP SCHEMA` уже ушёл бы
в `psql`, а при сбое самого `pg_restore` вставленный `RAISE EXCEPTION` при
`ON_ERROR_STOP=1` гарантированно срывает транзакцию (вместе с `DROP SCHEMA`) и
даёт ненулевой код — приложение по `&&` после этого не стартует. `--clean --if-exists` здесь не нужен и не помогает: он выносит `DROP ... IF EXISTS`
только для объектов из копии и без `CASCADE`, поэтому таблица с внешним ключом на `"User"`
или `"Solve"`, наросшая после копии, роняла восстановление целиком, а таблица без ключей
оседала в базе — и следующий `prisma migrate deploy` спотыкался о неё (`relation already
exists`). С пересозданием схемы лишним таблицам из будущего места не остаётся (#216).
Если после копии выходили релизы с миграциями, верните и приложение на релиз того времени
(раздел «Откат» выше), иначе новое приложение встретит старую схему.
