/*
  Привязка замера к конкретному экземпляру Edge (#253, замечание владельца к PR #262).

  Старый механизм искал браузер по владельцу фиксированного порта 9333: если там
  уже слушал другой отладочный браузер, проверка готовности проходила для него,
  и скрипт угонял его вкладку, а в finally слал Browser.close и taskkill чужому
  дереву. Здесь: браузер запускается с --remote-debugging-port=0 и собственным
  временным профилем, фактический адрес читается из файла DevToolsActivePort в
  корне ЭТОГО профиля, а процесс-владелец порта считается своим только когда его
  цепочка родителей доходит до нами же запущенного лаунчера. Нет подтверждения —
  отказ: вкладки чужого браузера не открываем и не завершаем его.

  Модуль — CommonJS, вся логика на внедрённых зависимостях (readFile, portOwner,
  parentOf, sleep): jest без ESM-конфигурации проверяет разрешение экземпляра на
  моках, не запуская реальных процессов.
*/
/* eslint-disable @typescript-eslint/no-require-imports -- модуль намеренно CommonJS (см. шапку) */
"use strict";

const path = require("node:path");

// Edge поднимается 1–3 с; запас — на холодный диск и антивирус.
const FILE_TIMEOUT_MS = 45000;
const POLL_INTERVAL_MS = 250;
// Глубина обхода предков: больше — только защита от петлёй в данных WMI.
const MAX_ANCESTRY_DEPTH = 16;

/** Разбор DevToolsActivePort: строка 1 — порт, строка 2 — ws-путь. Порт вне диапазона — null. */
function parseDevToolsActivePort(raw) {
  const [portLine, wsLine] = String(raw).split(/\r?\n/);
  const port = Number.parseInt(String(portLine).trim(), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { port, wsPath: String(wsLine || "").trim() };
}

/**
 * Свой ли процесс: идём по цепочке родителей до depth 16 и ищем лаунчер замера.
 * Windows сохраняет ParentProcessId даже после смерти родителя, поэтому отвалившийся
 * лаунчер Edge остаётся «родителем» браузерного дерева.
 */
function isOwnedBy(pid, launcherPid, parentOf) {
  const root = String(launcherPid);
  let cur = String(pid);
  const seen = new Set();
  for (let depth = 0; depth < MAX_ANCESTRY_DEPTH && cur && !seen.has(cur); depth++) {
    if (cur === root) return true;
    seen.add(cur);
    const next = parentOf ? parentOf(cur) : "";
    cur = String(next == null ? "" : next).trim();
  }
  return false;
}

/**
 * Разрешает адрес браузера, запущенного замером.
 *
 * deps: {
 *   launcherPid,  // PID нами же запущенного лаунчера Edge
 *   profileDir,   // временный профиль этого запуска (--user-data-dir)
 *   readFile,     // (path) => string; бросает, если файла ещё нет
 *   portOwner,    // (port) => PID-владелец порта ("" — никого)
 *   parentOf,     // (pid) => PID родителя ("" — неизвестно)
 *   sleep,        // (ms) => Promise
 *   timeoutMs, intervalMs,
 * }
 *
 * Возвращает { port, wsPath, endpoint, browserRoot } только когда адрес взят из
 * DevToolsActivePort нашего профиля и владелец порта подтверждён как процесс замера.
 * Иначе — отказ (исключение): ничего возвращать нечего, команды слать некому.
 */
async function resolveOwnedBrowser(deps) {
  const {
    launcherPid, profileDir, readFile, portOwner, parentOf, sleep,
    timeoutMs = FILE_TIMEOUT_MS, intervalMs = POLL_INTERVAL_MS,
  } = deps;
  const file = path.join(profileDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;

  let addr = null;
  while (!addr) {
    if (Date.now() >= deadline) {
      throw new Error(`DevToolsActivePort не появился за ${timeoutMs} мс (${file}) — браузер не поднялся`);
    }
    let raw = "";
    try {
      raw = readFile(file);
    } catch {
      /* файл пишется в момент старта — ещё нет */
    }
    if (raw) addr = parseDevToolsActivePort(raw);
    if (!addr) await sleep(intervalMs);
  }

  const owner = String(portOwner(addr.port) || "").trim();
  if (!owner || !isOwnedBy(owner, launcherPid, parentOf)) {
    throw new Error(
      `владелец порта ${addr.port} (PID ${owner || "?"}) не подтверждён как процесс замера — ` +
      "вкладки не открываем, завершать не будем"
    );
  }
  return {
    port: addr.port,
    wsPath: addr.wsPath,
    endpoint: `http://127.0.0.1:${addr.port}`,
    browserRoot: owner,
  };
}

/** Кроме запущенного процесса завершаем только подтверждённое дерево браузера. */
function killRoots(launcherPid, instance) {
  const root = instance?.browserRoot;
  return root && String(root) !== String(launcherPid) ? [launcherPid, root] : [launcherPid];
}

module.exports = { parseDevToolsActivePort, isOwnedBy, resolveOwnedBrowser, killRoots };
