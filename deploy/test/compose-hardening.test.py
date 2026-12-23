#!/usr/bin/env python3
"""
Проверка ужесточения прода-эталона (#127): у каждого контейнера — потолок
процессора (cpus) и процессов (pids_limit), cap_drop ALL и no-new-privileges;
приложение — read_only с tmpfs под временные каталоги и healthcheck, на который
опирается выкладка; база стартует пользователем postgres без возврата
возможностей и с tmpfs под сокет; миграции — read_only с tmpfs во /tmp.
Assert'ы идут по разобранному YAML эталона: серверная копия живёт на VPS, и её
содержимое здесь — единственный источник правды, который мы ещё и парсим
настоящей YAML-библиотекой, а не регэкспами.

  python3 deploy/test/compose-hardening.test.py [путь-к-compose]
"""
import pathlib
import sys

import yaml

# В CI консоль может быть не UTF-8 (например, cp1252) — вывод и ошибки
# должны переживать это без UnicodeEncodeError.
for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8", errors="replace")

DEFAULT = pathlib.Path(__file__).resolve().parents[1] / "docker-compose.prod.yml"
file = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT
cfg = yaml.safe_load(file.read_text(encoding="utf-8"))

services = cfg.get("services") or {}
if not services:
    sys.exit(f"в {file.name} нет ни одного сервиса")

failures: list[str] = []


def check(name: str, ok: bool, label: str) -> None:
    if not ok:
        failures.append(f"{name}: {label}")


for name, svc in sorted(services.items()):
    cpus = svc.get("cpus")
    check(name, isinstance(cpus, (int, float)) and cpus > 0,
          "нет потолка процессора (cpus)")
    pids = svc.get("pids_limit")
    check(name, isinstance(pids, int) and pids > 0,
          "нет потолка процессов (pids_limit)")
    caps = [str(c).upper() for c in svc.get("cap_drop") or []]
    check(name, "ALL" in caps, "cap_drop не сбрасывает ALL capabilities")
    sec = svc.get("security_opt") or []
    check(name, "no-new-privileges:true" in sec,
          "нет security_opt no-new-privileges:true")
    # Память была ограничена и раньше — заодно следим, не потеряли ли.
    check(name, bool(svc.get("mem_limit")), "пропал потолок памяти (mem_limit)")

app = services.get("app") or {}
if not app:
    sys.exit(f"в {file.name} нет сервиса app")
check("app", app.get("read_only") is True, "файловая система не read_only")
tmpfs = [str(t) for t in app.get("tmpfs") or []]
check("app", "/tmp" in tmpfs, "нет tmpfs под /tmp")
check("app", "/app/.next/cache" in tmpfs, "нет tmpfs под кеш Next (/app/.next/cache)")
hc = app.get("healthcheck") or {}
check("app", bool(hc.get("test")), "в compose нет healthcheck приложения")

db = services.get("db") or {}
check("db", bool(db.get("healthcheck", {}).get("test")), "у базы нет healthcheck")
# База под cap_drop ALL живёт только потому, что стартует сразу пользователем
# postgres: образ тогда не ни chown'ит каталог данных, ни сбрасывает
# привилегии через su-exec. Возврат возможностей этого не отменяет, а ровно
# их и просил добавить первый вариант ишью — поэтому следим за обоими.
check("db", str(db.get("user") or "") == "postgres",
      "база стартует не пользователем postgres")
check("db", not (db.get("cap_add") or []), "база вернула себе cap_add")
check("db", db.get("read_only") is True, "файловая система базы не read_only")
db_tmpfs = [str(t) for t in db.get("tmpfs") or []]
check("db", "/tmp" in db_tmpfs, "у базы нет tmpfs под /tmp")
check("db", "/var/run/postgresql" in db_tmpfs, "у базы нет tmpfs под каталог сокета")

migrate = services.get("migrate") or {}
if migrate:
    check("migrate", migrate.get("read_only") is True,
          "файловая система миграций не read_only")
    check("migrate", "/tmp" in [str(t) for t in migrate.get("tmpfs") or []],
          "у миграций нет tmpfs под /tmp")

if failures:
    print("Ужесточение прода-эталона не выполнено:", file=sys.stderr)
    for f in failures:
        print("  -", f, file=sys.stderr)
    sys.exit(1)

print(f"Ужесточение прода-эталона на месте: {', '.join(sorted(services))}")
