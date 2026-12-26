/*
  Регресс привязки экземпляра Edge к замеру (#253, замечание владельца к PR #262).

  Старый механизм брал браузер по владельцу фиксированного порта 9333 — при
  чужом отладочном браузере на том порту скрипт угонял его вкладку и слал
  Browser.close/taskkill чужому дереву. Здесь тот же сценарий подменён моками:
  запуск и «занятый порт» задаются фиктивными зависимостями, и проверяется,
  что чужому процессу не достаётся ни адрес для команд, ни право на завершение.
*/
/* eslint-disable @typescript-eslint/no-require-imports -- jest-тест собирается как CommonJS (preset ts-jest не трансформит ESM) */

const path = require("node:path");
const {
  parseDevToolsActivePort,
  isOwnedBy,
  resolveOwnedBrowser,
} = require("./browser-instance.cjs");

const LAUNCHER = "1111"; // PID лаунчера, который запустил замер
const PROFILE = path.join("C:", "temp", "rubik-qa-edge-AAAA");
const OUR_PORT = 9443; // порт, назначенный браузером (--remote-debugging-port=0)
const OLD_FIXED_PORT = 9333; // порт старого механизма — больше не используется
const FOREIGN_BROWSER = "9999"; // чужой отладочный браузер (не наш процесс)

const sleepNow = async () => {};

/** Зависимости разрешения с переопределениями; по умолчанию — наш браузер на нашем порту. */
function deps(overrides = {}) {
  return {
    launcherPid: LAUNCHER,
    profileDir: PROFILE,
    readFile: () => `${OUR_PORT}\n/devtools/browser/aaaa-bbbb\n`,
    portOwner: () => FOREIGN_BROWSER, // без parentOf-подтверждения даже «свой» pid чужой
    parentOf: () => "",
    sleep: sleepNow,
    timeoutMs: 2000,
    intervalMs: 1,
    ...overrides,
  };
}

/** План завершения, повторяющий finally скрипта: лаунчер всегда наш, корень — только подтверждённый. */
async function killPlan(resolved) {
  try {
    const inst = await resolved;
    return [LAUNCHER, inst.browserRoot].filter((p, i, a) => p && a.indexOf(p) === i);
  } catch {
    return [LAUNCHER];
  }
}

describe("parseDevToolsActivePort", () => {
  test("порт и ws-путь из двух строк", () => {
    expect(parseDevToolsActivePort("9443\n/devtools/browser/aaaa\n")).toEqual({
      port: 9443,
      wsPath: "/devtools/browser/aaaa",
    });
  });
  test("мусор или порт вне диапазона — null", () => {
    expect(parseDevToolsActivePort("abc\n")).toBeNull();
    expect(parseDevToolsActivePort("70000\n/devtools/browser/x\n")).toBeNull();
  });
});

describe("resolveOwnedBrowser — нормальный запуск", () => {
  test("адрес из DevToolsActivePort своего профиля, завершение разрешено", async () => {
    const readFile = jest.fn(() => `${OUR_PORT}\n/devtools/browser/aaaa\n`);
    const portOwner = jest.fn(() => "2222");
    const inst = await resolveOwnedBrowser(deps({ readFile, portOwner, parentOf: (pid) => (pid === "2222" ? LAUNCHER : "") }));
    expect(inst).toEqual({
      port: OUR_PORT,
      wsPath: "/devtools/browser/aaaa",
      endpoint: `http://127.0.0.1:${OUR_PORT}`,
      browserRoot: "2222",
    });
    // читали именно профиль этого запуска, а не чужой
    expect(readFile).toHaveBeenCalledWith(path.join(PROFILE, "DevToolsActivePort"));
    // владельца спрашивали только для нашего назначенного порта
    expect(portOwner).toHaveBeenCalledWith(OUR_PORT);
    await expect(killPlan(Promise.resolve(inst))).resolves.toEqual([LAUNCHER, "2222"]);
  });

  test("владелец порта — сам лаунчер (headless без отсоединения)", async () => {
    const inst = await resolveOwnedBrowser(deps({
      portOwner: () => LAUNCHER,
      parentOf: () => "",
    }));
    expect(inst.browserRoot).toBe(LAUNCHER);
  });
});

describe("resolveOwnedBrowser — чужой браузер на порту", () => {
  test("владелец порта вне дерева замера: отказ, чужой PID не уходит на завершение", async () => {
    const portOwner = jest.fn(() => FOREIGN_BROWSER);
    // дерево чужого браузера висит над своим drv.exe, к нашему лаунчеру не доходит
    const parentOf = (pid) => (pid === FOREIGN_BROWSER ? "777" : "776");
    const resolved = resolveOwnedBrowser(deps({ portOwner, parentOf }));
    await expect(resolved).rejects.toThrow(/не подтверждён как процесс замера/);
    // старый механизм спросил бы владельца порта 9333 — теперь только нашего назначенного порта
    expect(portOwner).toHaveBeenCalledWith(OUR_PORT);
    expect(portOwner).not.toHaveBeenCalledWith(OLD_FIXED_PORT);
    // «план завершения» не содержит чужого PID — taskkill/Browser.close до него не дойдут
    await expect(killPlan(resolved)).resolves.toEqual([LAUNCHER]);
  });

  test("порт назначен, но слушателя нет — отказ без плана на чужой PID", async () => {
    const resolved = resolveOwnedBrowser(deps({ portOwner: () => "", parentOf: () => LAUNCHER }));
    await expect(resolved).rejects.toThrow(/не подтверждён/);
    await expect(killPlan(resolved)).resolves.toEqual([LAUNCHER]);
  });
});

describe("resolveOwnedBrowser — нет подтверждения", () => {
  test("DevToolsActivePort не появился: отказ по таймауту, команд нет вообще", async () => {
    const readFile = jest.fn(() => {
      throw new Error("ENOENT");
    });
    const portOwner = jest.fn();
    await expect(
      resolveOwnedBrowser(deps({ readFile, portOwner, timeoutMs: 50 }))
    ).rejects.toThrow(/не появился/);
    // никто не опрашивался и не получил бы команд: адрес так и не назначен
    expect(portOwner).not.toHaveBeenCalled();
    expect(readFile).toHaveBeenCalledWith(path.join(PROFILE, "DevToolsActivePort"));
  });

  test("цепочка родителей с петлёй не зацикливается — отказ", () => {
    expect(isOwnedBy("55", LAUNCHER, (pid) => (pid === "55" ? "66" : "55"))).toBe(false);
  });
});
