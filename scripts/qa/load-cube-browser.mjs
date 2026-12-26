/*
  Замер нагрузки локальных сценариев с 3D-кубом (#253), окна S0–S3.

  Снимает нагрузку последовательно: сервер разработки без страницы, страница
  с кубом в покое, та же страница во время вращения, контрольная страница без
  3D. Браузер — настоящий (Edge в новом безголовом режиме), управление по CDP
  через встроенный в Node WebSocket: новых зависимостей нет. Каждая строка
  журнала — факт, который идёт в отчёт: WebGL-рендерер, кадры в секунду,
  время отклика команды в окне замера.

  Экземпляр браузера привязан к замеру (замечание владельца к PR #262): на каждый
  запуск — свой временный профиль и --remote-debugging-port=0; фактический адрес
  читается из DevToolsActivePort этого профиля, а владелец порта признаётся своим
  только по цепочке родителей до нашего лаунчера (scripts/qa/browser-instance.cjs).
  Чужому браузеру команды не шлются и он не завершается ни при каком раскладе.

  Сервер разработки (`next dev` на 3000) должен быть запущен заранее.

  node scripts/qa/load-cube-browser.mjs <путь-к-csv>
*/

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Хелпер разрешения экземпляра — CommonJS, чтобы его же проверял jest без ESM-конфига.
const require = createRequire(import.meta.url);
const { resolveOwnedBrowser } = require("./browser-instance.cjs");

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CSV = process.argv[2];
if (!CSV) {
  console.error("usage: node scripts/qa/load-cube-browser.mjs <csv-path>");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** PID процесса, слушающий порт (для дерева браузера: лаунчер Edge умирает сразу). */
function portOwner(port) {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `(Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -First 1 -ExpandProperty OwningProcess)`],
    { encoding: "utf8" });
  return (r.stdout || "").trim();
}

/** PID родителя процесса: Windows сохраняет ParentProcessId и после смерти родителя. */
function parentOf(pid) {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object -ExpandProperty ParentProcessId)`],
    { encoding: "utf8" });
  return (r.stdout || "").trim();
}

/** Сколько времени занял запуск пустой команды — грубая проба отзывчивости машины. */
function latencyProbe(label) {
  const t0 = Date.now();
  spawnSync("cmd.exe", ["/c", "ver"], { stdio: "ignore" });
  console.log(`LAT,${label},${Date.now() - t0}`);
}

function sampler(label, seconds, extra = []) {
  return new Promise((resolve, reject) => {
    const args = [
      "-NoProfile", "-ExecutionPolicy", "Bypass",
      "-File", "scripts/qa/load-window.ps1",
      "-Label", label, "-Seconds", String(seconds), "-CsvPath", CSV,
      ...extra,
    ];
    const p = spawn("powershell.exe", args, { stdio: "ignore" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`sampler ${label}: ${code}`))));
  });
}

async function waitJson(url, opts, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, opts);
      if (r.ok) return await r.json();
    } catch {
      /* порт ещё не поднялся */
    }
    await sleep(500);
  }
  throw new Error(`not ready: ${url}`);
}

/** Минимальный клиент CDP-страницы поверх встроенного WebSocket. */
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.next = 1;
    this.pending = new Map();
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    };
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("ws error"));
    });
  }
  cmd(method, params = {}) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const r = await this.cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  }
}

const RENDERER_EXPR = `(() => {
  const c = document.querySelector('canvas');
  if (!c) return 'no-canvas';
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) return 'no-webgl';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
})()`;

const fpsExpr = (sec) => `new Promise((res) => {
  let n = 0; const t0 = performance.now();
  const f = () => { n++; if (performance.now() - t0 < ${sec * 1000}) requestAnimationFrame(f); else res(+(n / ${sec}).toFixed(1)); };
  requestAnimationFrame(f);
})`;

async function drag(page, x0, y0, x1, y1, steps = 8) {
  await page.cmd("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await page.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(x0 + (x1 - x0) * k), y: Math.round(y0 + (y1 - y0) * k), button: "left", buttons: 1 });
    await sleep(35);
  }
  await page.cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: y1, button: "left", buttons: 0 });
}

async function rotate(page, seconds, stop) {
  const box = JSON.parse(await page.eval(`(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height}); })()`));
  const cx = Math.round(box.x + box.w / 2);
  const cy = Math.round(box.y + box.h / 2);
  // жёсткий потолок на случай зависшего сэмплера; обычно крутим, пока жива выборка
  const deadline = Date.now() + seconds * 1000;
  let n = 0;
  while (Date.now() < deadline && !(stop && stop())) {
    if (n % 2 === 0) {
      // жёсткий поворот слоя по стикеру в центре сцены
      await drag(page, cx + 40, cy + 30, cx + 130, cy + 110);
    } else {
      // вращение обзора за пределами куба
      await drag(page, Math.round(box.x + 60), Math.round(box.y + 40), cx - 120, cy - 80);
    }
    await sleep(120);
    n++;
  }
  return n;
}

async function shot(page, file) {
  const r = await page.cmd("Page.captureScreenshot", { format: "png" });
  writeFileSync(file, Buffer.from(r.data, "base64"));
}

async function main() {
  // Прогрев маршрутов: первая compilation в next dev дольше любого замера.
  for (const path of ["/trainer", "/learn"]) {
    let ok = false;
    for (let i = 0; i < 120 && !ok; i++) {
      try {
        ok = (await fetch(`http://localhost:3000${path}`)).ok;
      } catch {
        /* сервер поднимается */
      }
      if (!ok) await sleep(1000);
    }
    if (!ok) throw new Error(`dev server не отдал ${path}`);
  }
  await sleep(2000);

  // S0 — прогретый сервер разработки, страница не открыта.
  await sampler("S0-dev-idle", 30, ["-DevPort", "3000"]);
  latencyProbe("S0");

  // Временный профиль на каждый запуск: в его корне Edge сам пишет фактический
  // порт DevToolsActivePort (--remote-debugging-port=0 назначает свободный порт).
  const profileDir = mkdtempSync(join(tmpdir(), "rubik-qa-edge-"));
  const edge = spawn(EDGE, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--window-size=1280,800",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], { stdio: "ignore" });
  // Экземпляр и страница живут до finally: адрес и корень дерева подтверждает
  // resolveOwnedBrowser, лаунчер Edge к концу прогона обычно уже завершился сам.
  let inst = null;
  let page = null;
  try {
    inst = await resolveOwnedBrowser({
      launcherPid: edge.pid,
      profileDir,
      readFile: (p) => readFileSync(p, "utf8"),
      portOwner,
      parentOf,
      sleep,
    });
    console.log(`BROWSER_ROOT,${inst.browserRoot},port,${inst.port}`);
    await waitJson(`${inst.endpoint}/json/version`);
    let target = null;
    for (let i = 0; i < 60 && !target; i++) {
      try {
        const r = await fetch(`${inst.endpoint}/json/list`);
        if (r.ok) target = (await r.json()).find((t) => t.type === "page");
      } catch {
        /* список ещё пуст */
      }
      if (!target) await sleep(500);
    }
    if (!target) throw new Error("нет page-таргета в Edge");
    page = new Cdp(target.webSocketDebuggerUrl);
    await page.open();
    await page.cmd("Page.enable");
    await page.cmd("Page.navigate", { url: "http://localhost:3000/trainer" });

    let canvas = false;
    for (let i = 0; i < 60 && !canvas; i++) {
      canvas = await page.eval("!!document.querySelector('canvas')");
      if (!canvas) await sleep(1000);
    }
    if (!canvas) throw new Error("canvas так и не появился — жив ли dev server на 3000?");
    await sleep(3000); // окружение, тени, первый кадр

    console.log("RENDERER,edge," + (await page.eval(RENDERER_EXPR)));
    console.log("FPS,S1-cube-idle," + (await page.eval(fpsExpr(5))));

    // S1 — страница с кубом в покое.
    const s1 = sampler("S1-cube-idle", 30, ["-DevPort", "3000", "-BrowserRootPids", inst.browserRoot]);
    await sleep(15000);
    latencyProbe("S1");
    await s1;

    // S2 — вращение на всё окно замера: счётчик на этой машине берётся ~2.5 с,
    // поэтому окно привязано не к секундам, а к завершению выборки сэмплера.
    await shot(page, process.env.TEMP + "\\rubik-qa-before.png");
    let s2done = false;
    const s2 = sampler("S2-cube-rotate", 14, ["-DevPort", "3000", "-BrowserRootPids", inst.browserRoot]);
    s2.then(() => { s2done = true; }, () => { s2done = true; });
    const drags = await rotate(page, 180, () => s2done);
    await shot(page, process.env.TEMP + "\\rubik-qa-after.png");
    latencyProbe("S2");
    await s2;
    console.log("DRAGS,S2," + drags);

    // S3 — контрольная страница без 3D-сцены.
    await page.cmd("Page.navigate", { url: "http://localhost:3000/learn" });
    await sleep(4000);
    console.log("FPS,S3-learn-idle," + (await page.eval(fpsExpr(3))));
    const s3 = sampler("S3-learn-idle", 30, ["-DevPort", "3000", "-BrowserRootPids", inst.browserRoot]);
    await sleep(15000);
    latencyProbe("S3");
    await s3;

    await page.cmd("Page.navigate", { url: "about:blank" });
  } finally {
    // Команды и taskkill — только процессам, подтверждённо принадлежащим замеру:
    // нашему лаунчеру (его дерево всегда наше) и, если экземпляр подтверждён,
    // владельцу порта в этом дереве. Неподтверждённый процесс остаётся нетронутым.
    // Сначала штатный Browser.close (не ждём дольше 1,5 с — если браузер уже мёртв,
    // ответ не придёт), затем WebSocket, чтобы Node не висел на открытом сокете.
    if (page) {
      try { await Promise.race([page.cmd("Browser.close"), sleep(1500)]); } catch { /* браузер уже мёртв */ }
      try { page.ws.close(); } catch { /* сокет уже закрыт */ }
    }
    const killRoots = inst && String(inst.browserRoot) !== String(edge.pid)
      ? [edge.pid, inst.browserRoot]
      : [edge.pid];
    for (const pid of killRoots) {
      spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    }
    // Временный профиль — наш, удаляем после зачистки дерева; Windows ещё
    // секунду-другую держит файлы после taskkill, поэтому пауза и ретраи.
    if (profileDir.includes("rubik-qa-edge-")) {
      await sleep(1000);
      try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* файлы ещё заняты */ }
    }
  }
  console.log("DONE");
}

main().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
