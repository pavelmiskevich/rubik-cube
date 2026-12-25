/**
 * Проверка здоровья (#120): на неё смотрят HEALTHCHECK образа, скрипт
 * выкладки и workflow Uptime. Тесты закрепляют, что недоступная или
 * зависшая база даёт 503, а не 200 и не бесконечное ожидание, и что наружу
 * не уходят подробности ошибки.
 */

import { createSharedQuery, healthResponse } from "./health";

describe("healthResponse", () => {
  it("отвечает 200, когда база ответила", async () => {
    const res = await healthResponse(async () => undefined, 1000);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("отвечает 503, когда запрос к базе упал", async () => {
    const query = async () => {
      throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=secret");
    };

    const res = await healthResponse(query, 1000);

    expect(res.status).toBe(503);
    const body = await res.text();
    expect(body).toBe("unavailable");
    expect(body).not.toMatch(/ECONNREFUSED|5432|secret/);
  });

  it("отвечает 503, когда база не ответила за отведённое время", async () => {
    const hanging = () => new Promise<never>(() => {});

    const started = Date.now();
    const res = await healthResponse(hanging, 50);

    expect(res.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("запрещает кэшировать ответ", async () => {
    const ok = await healthResponse(async () => undefined, 1000);
    const down = await healthResponse(async () => {
      throw new Error("down");
    }, 1000);

    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(down.headers.get("cache-control")).toBe("no-store");
  });
});

/*
  Single-flight (#215): /api/health открыт и опрашивается постоянно (HEALTHCHECK,
  Uptime, внешний трафик). N параллельных обращений при зависшей базе занимали
  все соединения пула и выстраивали в очередь пользовательские запросы.
*/
describe("single-flight для health (#215)", () => {
  it("N параллельных обращений — один запрос к базе, ответ у каждого свой", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const query = jest.fn(() => gate);
    const once = createSharedQuery(query);

    const five = Promise.all([
      healthResponse(once, 1000),
      healthResponse(once, 1000),
      healthResponse(once, 1000),
      healthResponse(once, 1000),
      healthResponse(once, 1000),
    ]);
    await Promise.resolve();
    release();
    const responses = await five;

    expect(query).toHaveBeenCalledTimes(1);
    // Ответы не переиспользуются: тело Response читается один раз.
    expect(responses).toHaveLength(5);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    }
  });

  it("база зависла: новая волна не создаёт запросов — ждёт живой, health отвечает 503", async () => {
    const query = jest.fn(() => new Promise<never>(() => {}));
    const once = createSharedQuery(query);

    const started = Date.now();
    // Первая волна не дождётся базы и ответит 503 за свой таймаут…
    expect((await healthResponse(once, 15)).status).toBe(503);
    // …вторая присоединится к тому же живому запросу, а не встанет в очередь
    // пула новым — иначе опросы накапливали бы элементы в pg-pool.
    expect((await healthResponse(once, 15)).status).toBe(503);

    expect(query).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("после оседания живого запроса следующий заход идёт в базу заново", async () => {
    const query = jest
      .fn<[], Promise<unknown>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("down"));
    const once = createSharedQuery(query);

    expect((await healthResponse(once, 1000)).status).toBe(200);
    expect((await healthResponse(once, 1000)).status).toBe(503);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
