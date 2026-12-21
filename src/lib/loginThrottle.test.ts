/**
 * Правило лимита входа (#101): считаются только неудачи, по паре «адрес +
 * email» и по адресу целиком. Каждый тест получает свежий модуль — счётчики
 * живут в его памяти — и подменённые часы.
 */

let throttle: typeof import("./loginThrottle");

const IP = "203.0.113.7";
const NEIGHBOUR_IP = "198.51.100.9";

beforeEach(async () => {
  jest.resetModules();
  // Счётчики живут на globalThis (общие для всех копий модуля) — чистим руками.
  delete (globalThis as { rateLimitBuckets?: unknown }).rateLimitBuckets;
  delete (globalThis as { loginInFlight?: unknown }).loginInFlight;
  jest.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
  throttle = await import("./loginThrottle");
});

afterEach(() => {
  jest.useRealTimers();
});

const failTimes = (n: number, ip: string, email: string) => {
  for (let i = 0; i < n; i++) throttle.loginFailed(ip, email);
};

/** Все попытки с одной почты считаются по одному ключу — как в `authorize`. */
const sameEmail = (n: number) => Array.from({ length: n }, () => "ivan@example.com");

/**
 * Заблокирована ли пара — через резервирование попытки (#214): проверить
 * лимит теперь можно только вместе с резервом, поэтому резерв сразу и снимаем.
 */
const blocked = (ip: string, email: string) => {
  const done = throttle.loginStart(ip, email);
  if (!done) return true;
  done();
  return false;
};

describe("пара «адрес + email»", () => {
  it("пятая неудача блокирует пару, четыре — ещё нет", () => {
    failTimes(4, IP, "ivan@example.com");
    expect(blocked(IP, "ivan@example.com")).toBe(false);

    throttle.loginFailed(IP, "ivan@example.com");
    expect(blocked(IP, "ivan@example.com")).toBe(true);
  });

  it("соседи за тем же адресом с другими почтами не блокируются", () => {
    failTimes(5, IP, "ivan@example.com");

    expect(blocked(IP, "maria@example.com")).toBe(false);
    expect(blocked(IP, "petr@example.com")).toBe(false);
  });

  it("тот же email с другого адреса не блокируется", () => {
    failTimes(5, IP, "ivan@example.com");

    expect(blocked(NEIGHBOUR_IP, "ivan@example.com")).toBe(false);
  });

  it("успешный вход сбрасывает счётчик пары", () => {
    failTimes(4, IP, "ivan@example.com");
    throttle.loginSucceeded(IP, "ivan@example.com");
    failTimes(4, IP, "ivan@example.com");

    expect(blocked(IP, "ivan@example.com")).toBe(false);
  });

  it("через 15 минут после первой неудачи пара снова свободна", () => {
    failTimes(5, IP, "ivan@example.com");

    jest.advanceTimersByTime(throttle.LOGIN_WINDOW_MS - 1);
    expect(blocked(IP, "ivan@example.com")).toBe(true);

    jest.advanceTimersByTime(1);
    expect(blocked(IP, "ivan@example.com")).toBe(false);
  });
});

describe("адрес целиком", () => {
  it("пятидесятая неудача по разным почтам блокирует адрес для всех", () => {
    for (let i = 0; i < 49; i++) throttle.loginFailed(IP, `user${i}@example.com`);
    expect(blocked(IP, "fresh@example.com")).toBe(false);

    throttle.loginFailed(IP, "user49@example.com");
    expect(blocked(IP, "fresh@example.com")).toBe(true);
    expect(blocked(NEIGHBOUR_IP, "fresh@example.com")).toBe(false);
  });

  it("успешный вход счётчик адреса не сбрасывает — перебор не разбавить своим аккаунтом", () => {
    for (let i = 0; i < 49; i++) {
      throttle.loginFailed(IP, `user${i}@example.com`);
      throttle.loginSucceeded(IP, "attacker@example.com");
    }
    throttle.loginFailed(IP, "user49@example.com");

    expect(blocked(IP, "anyone@example.com")).toBe(true);
  });
});

describe("успешные входы", () => {
  it("не расходуют лимит: сотня успешных входов с одного адреса проходит", () => {
    for (let i = 0; i < 100; i++) {
      expect(blocked(IP, `user${i % 10}@example.com`)).toBe(false);
      throttle.loginSucceeded(IP, `user${i % 10}@example.com`);
    }
  });
});

describe("резерв попытки в полёте (#214)", () => {
  const email = "ivan@example.com";

  it("волна из 20 резервов на пустом счётчике — проходит не больше пяти", () => {
    const reserves = sameEmail(20)
      .map((e) => throttle.loginStart(IP, e))
      .filter((done): done is () => void => done !== null);
    expect(reserves).toHaveLength(5);

    reserves.forEach((done) => done());
    expect(throttle.loginStart(IP, email)).not.toBeNull();
  });

  it("резервы расходуют бюджет пары вместе с неудачами", () => {
    failTimes(3, IP, email);
    const first = throttle.loginStart(IP, email);
    const second = throttle.loginStart(IP, email);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    // 3 неудачи + 2 в полёте = 5 — шестой попытке места не осталось.
    expect(throttle.loginStart(IP, email)).toBeNull();

    first!();
    expect(throttle.loginStart(IP, email)).not.toBeNull();
  });

  it("освобождение повторного вызова не отнимает чужие слоты", () => {
    const reserves = sameEmail(3).map((e) => throttle.loginStart(IP, e)!);
    reserves[0]();
    reserves[0](); // случайный повторный release — безвреден

    // В полёте остались двое: свободны ещё три слота, четвёртому — отказ.
    expect(sameEmail(4).filter((e) => throttle.loginStart(IP, e) !== null)).toHaveLength(3);
  });

  it("лимит адреса учитывает резервы по другим почтам", () => {
    const first = throttle.loginStart(IP, "user0@example.com");
    for (let i = 1; i < 50; i++) {
      expect(throttle.loginStart(IP, `user${i}@example.com`)).not.toBeNull();
    }
    expect(throttle.loginStart(IP, "fresh@example.com")).toBeNull();

    first!();
    expect(throttle.loginStart(IP, "fresh@example.com")).not.toBeNull();
  });

  it("резерв освобождается и при неудаче, и при успехе — лимит не расходуется зря", () => {
    const attempt = throttle.loginStart(IP, email)!;
    throttle.loginFailed(IP, email);
    attempt();

    // Осталось четыре слота из пяти: один неудачный расход, как и раньше.
    expect(sameEmail(5).filter((e) => throttle.loginStart(IP, e) !== null)).toHaveLength(4);
  });
});
