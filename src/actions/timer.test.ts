/**
 * saveSolve — публичная точка входа: урок в неё приходит из адреса, который
 * пишется руками. Тесты закрепляют, что подложенный урок не ломает сохранение
 * и не попадает в базу, а принятый — пишется рядом со своим скрамблом.
 */

const auth = jest.fn();
const upsert = jest.fn();
const create = jest.fn();
const findMany = jest.fn();
const deleteMany = jest.fn();
const updateMany = jest.fn();

jest.mock("@/auth", () => ({ auth: () => auth() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    trainingSession: { upsert: (...args: unknown[]) => upsert(...args) },
    solve: {
      create: (...args: unknown[]) => create(...args),
      findMany: (...args: unknown[]) => findMany(...args),
      deleteMany: (...args: unknown[]) => deleteMany(...args),
      updateMany: (...args: unknown[]) => updateMany(...args),
    },
  },
}));

import { deleteSolve, saveSolve, setSolvePenalty } from "./timer";
import { LESSONS } from "@/content/lessons";

const practised = LESSONS.find((lesson) => lesson.practice)!;
const plain = LESSONS.find((lesson) => !lesson.practice)!;

/** Что ушло в базу последним вызовом solve.create. */
const written = () => create.mock.calls.at(-1)?.[0].data;

/** Ключи окон лимита частоты: отказ по времени обязан наступать до их траты. */
const spentLimitKeys = () =>
  [...((globalThis as { rateLimitBuckets?: Map<string, unknown> }).rateLimitBuckets ?? new Map()).keys()];

beforeEach(() => {
  auth.mockReset();
  upsert.mockReset();
  create.mockReset();
  findMany.mockReset();
  deleteMany.mockReset();
  updateMany.mockReset();
  // Счётчики лимитов — на globalThis, общие для всех тестов файла.
  (globalThis as { rateLimitBuckets?: Map<string, unknown> }).rateLimitBuckets?.clear();
  delete process.env.MAX_SOLVES_PER_USER;
  auth.mockResolvedValue({ user: { id: "user-1" } });
  upsert.mockResolvedValue({});
  create.mockResolvedValue({ id: "solve-1" });
  findMany.mockResolvedValue([]);
  deleteMany.mockResolvedValue({ count: 0 });
  updateMany.mockResolvedValue({ count: 1 });
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("saveSolve", () => {
  it("без входа ничего не пишет", async () => {
    auth.mockResolvedValue(null);

    const result = await saveSolve(12_345, "R U", practised.slug);

    expect(result.success).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("без урока — свободная сборка", async () => {
    const result = await saveSolve(12_345, "R U");

    expect(result).toEqual({ success: true, id: "solve-1" });
    expect(written()).toEqual({
      // 9f1: 12.345 усекается до сотых — 12.34.
      timeMs: 12_340,
      scramble: "R U",
      trainingSessionId: "user-1",
      lessonSlug: null,
    });
  });

  it("сборка с тренируемого урока пишется с уроком и своим скрамблом", async () => {
    const result = await saveSolve(12_345.4, "R U F", practised.slug);

    expect(result).toEqual({ success: true, id: "solve-1" });
    expect(written()).toEqual({
      // 9f1: в базе записанный результат — усечённый до сотых, а не округлённый.
      timeMs: 12_340,
      scramble: "R U F",
      trainingSessionId: "user-1",
      lessonSlug: practised.slug,
    });
  });

  it("пишет время, усечённое до своей точности, а не округлённое (9f1/9f2, #179)", async () => {
    await saveSolve(10_009.8, "R U");
    expect(written().timeMs).toBe(10_000);
    await saveSolve(600_050, "R U");
    expect(written().timeMs).toBe(600_000);
  });

  it("короче сотой — случайное касание, а не результат", async () => {
    const result = await saveSolve(4.5, "R U");

    expect(result.success).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("несуществующий урок не ломает сохранение и в базу не пишется", async () => {
    const result = await saveSolve(12_345, "R U", "no-such-lesson");

    expect(result).toEqual({ success: true, id: "solve-1" });
    expect(written().lessonSlug).toBeNull();
  });

  it("урок без practice сохраняется свободной сборкой", async () => {
    const result = await saveSolve(12_345, "R U", plain.slug);

    expect(result).toEqual({ success: true, id: "solve-1" });
    expect(written().lessonSlug).toBeNull();
  });

  it("мусор вместо урока сохраняется свободной сборкой", async () => {
    for (const bad of [[practised.slug], { slug: practised.slug }, 42, "x".repeat(10_000)]) {
      expect(await saveSolve(12_345, "R U", bad as unknown as string)).toEqual({ success: true, id: "solve-1" });
      expect(written().lessonSlug).toBeNull();
    }
  });

  it("некорректное время отклоняется и с уроком", async () => {
    const result = await saveSolve(-1, "R U", practised.slug);

    expect(result.success).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  // #142: нестроковый скрамбл — размеченный отказ, а не общий «Не удалось
  // сохранить», и отказ до лимитов частоты и до обращений к базе.
  it.each([
    ["числом", 42 as unknown as string],
    ["массивом", ["R", "U"] as unknown as string],
    ["объектом", { text: "R U" } as unknown as string],
    ["true", true as unknown as string],
  ])("нестроковый скрамбл (%s) отклоняется внятным отказом до базы", async (_name, garbage) => {
    const result = await saveSolve(12_345, garbage);

    expect(result).toEqual({ success: false, error: "Некорректный скрамбл" });
    expect(upsert).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("мусорный скрамбл не расходует лимит частоты (#142)", async () => {
    for (let i = 0; i < 20; i++) {
      expect(await saveSolve(12_345, i as unknown as string)).toEqual({
        success: false,
        error: "Некорректный скрамбл",
      });
    }

    const result = await saveSolve(12_345, "R U");
    expect(result.success).toBe(true);
  });

  it("сборка короче полумиллисекунды отклоняется, а не пишется нулём (#223)", async () => {
    // Округление происходило после проверки: 0.1 мс проходила валидацию,
    // превращалась в 0 мс и навсегда портила «Лучшую» сборку.
    const result = await saveSolve(0.1, "R U");

    expect(result).toEqual({ success: false, error: "Некорректное время сборки" });
    expect(create).not.toHaveBeenCalled();
    expect(spentLimitKeys()).toEqual([]);
  });

  it("значение на долю миллисекунды выше часового потолка отклоняется (#223)", async () => {
    // 3 600 000,1 мс: округление до проверки давало ровно потолок, и
    // «забытый работающим таймер» час проходил валидацию.
    const HOUR_MS = 60 * 60 * 1000;
    const result = await saveSolve(HOUR_MS + 0.1, "R U");

    expect(result).toEqual({ success: false, error: "Некорректное время сборки" });
    expect(create).not.toHaveBeenCalled();
    expect(spentLimitKeys()).toEqual([]);
  });

  it("BigInt вместо числа — структурированный отказ, а не TypeError (#223)", async () => {
    // Math.round(BigInt) бросает TypeError: точка входа обязана отвечать
    // тем же отказом, что и для прочего некорректного времени.
    const result = await saveSolve(12n as unknown as number, "R U");

    expect(result).toEqual({ success: false, error: "Некорректное время сборки" });
    expect(create).not.toHaveBeenCalled();
    expect(spentLimitKeys()).toEqual([]);
  });

  it("недоступная база даёт размеченную ошибку, а не исключение", async () => {
    create.mockRejectedValue(new Error("connection refused"));

    const result = await saveSolve(12_345, "R U", practised.slug);

    expect(result).toEqual({ success: false, error: expect.any(String) });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("saveSolve: лимиты частоты (#126)", () => {
  /** Подменяет часы: лимитер считает окна по Date.now. */
  const clockAt = (ms: number) => jest.spyOn(Date, "now").mockReturnValue(ms);

  it("цикл из тысячи вызовов подряд записывает не больше лимита", async () => {
    clockAt(1_000_000);
    const results = [];
    for (let i = 0; i < 1000; i++) results.push(await saveSolve(12_345, "R U"));

    expect(create).toHaveBeenCalledTimes(10);
    expect(results.filter((r) => r.success)).toHaveLength(10);
    expect(results.at(-1)).toEqual({
      success: false,
      error: expect.stringMatching(/^Слишком часто — попробуйте через \d+ с$/),
    });
  });

  it("обычная тренировка в лимит не упирается: десять сборок подряд проходят", async () => {
    clockAt(1_000_000);
    for (let i = 0; i < 10; i++) {
      expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
    }
    expect(create).toHaveBeenCalledTimes(10);
  });

  it("одиннадцатая подряд отклоняется, а через десять секунд снова пишется", async () => {
    const clock = clockAt(1_000_000);
    for (let i = 0; i < 10; i++) await saveSolve(12_345, "R U");

    expect((await saveSolve(12_345, "R U")).success).toBe(false);

    clock.mockReturnValue(1_000_000 + 10_000);
    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
    expect(create).toHaveBeenCalledTimes(11);
  });

  it("за час — не больше шестисот, даже по сборке в десять секунд", async () => {
    const clock = clockAt(1_000_000);
    let saved = 0;
    for (let i = 0; i < 700; i++) {
      clock.mockReturnValue(1_000_000 + i * 5_000);
      if ((await saveSolve(12_345, "R U")).success) saved++;
    }
    // 700 сборок по одной в 5 секунд — меньше часа; пройти должны ровно 600.
    expect(saved).toBe(600);
  });

  it("исчерпанный часовой лимит не подменяется окном burst (#223)", async () => {
    const clock = clockAt(1_000_000);
    for (let i = 0; i < 600; i++) {
      clock.mockReturnValue(1_000_000 + i * 5_000);
      expect((await saveSolve(12_345, "R U")).success).toBe(true);
    }

    // Часовое окно открылось первым вызовом и сгорит через 3 600 000 мс —
    // просить человека ждать «10 с» вместо этого значит врать ему.
    clock.mockReturnValue(4_000_000);
    for (let i = 0; i < 12; i++) {
      expect(await saveSolve(12_345, "R U")).toEqual({
        success: false,
        error: "Слишком часто — попробуйте через 600 с",
      });
    }
  });

  it("отклонённые по burst вызовы не сжигают часовую квоту", async () => {
    const clock = clockAt(1_000_000);
    for (let i = 0; i < 10; i++) {
      expect((await saveSolve(12_345, "R U")).success).toBe(true);
    }
    // 600 отклонённых вызовов в том же окне burst: на старом коде каждый
    // инкрементировал и часовой счётчик, сжигая всю квоту часа.
    for (let i = 0; i < 600; i++) {
      expect((await saveSolve(12_345, "R U")).success).toBe(false);
    }

    clock.mockReturnValue(1_000_000 + 10_000);
    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
  });

  it("повторы при исчерпанном часовом лимите не забивают burst", async () => {
    const clock = clockAt(1_000_000);
    for (let i = 0; i < 600; i++) {
      clock.mockReturnValue(1_000_000 + i * 5_000);
      expect((await saveSolve(12_345, "R U")).success).toBe(true);
    }

    // Часовое окно истекает в 4_600_000; за 5 с до этого долбим сохранение.
    // На старом коде эти отказы расходовали burst, и после конца часа
    // пользователь упирался в свежее окно burst ещё на секунды.
    clock.mockReturnValue(4_595_000);
    for (let i = 0; i < 20; i++) {
      expect((await saveSolve(12_345, "R U")).success).toBe(false);
    }

    clock.mockReturnValue(4_600_000);
    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
  });

  it("лимит у каждого свой: соседу чужие сборки не мешают", async () => {
    clockAt(1_000_000);
    for (let i = 0; i < 10; i++) await saveSolve(12_345, "R U");

    auth.mockResolvedValue({ user: { id: "user-2" } });
    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
  });

  it("без входа лимит не расходуется", async () => {
    clockAt(1_000_000);
    auth.mockResolvedValue(null);
    for (let i = 0; i < 20; i++) await saveSolve(12_345, "R U");

    auth.mockResolvedValue({ user: { id: "user-1" } });
    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
  });
});

describe("saveSolve: потолок числа сборок (#126)", () => {
  it("ищет сборки сверх тысячи у этого человека, от новых к старым", async () => {
    await saveSolve(12_345, "R U");

    expect(findMany).toHaveBeenCalledWith({
      where: { trainingSession: { userId: "user-1" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: 1000,
      select: { id: true },
    });
  });

  it("вытесняет самые старые сверх потолка", async () => {
    findMany.mockResolvedValue([{ id: "old-1" }, { id: "old-2" }]);

    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["old-1", "old-2"] } } });
  });

  it("в пределах потолка ничего не удаляет", async () => {
    await saveSolve(12_345, "R U");

    expect(deleteMany).not.toHaveBeenCalled();
  });

  it("потолок берётся из MAX_SOLVES_PER_USER", async () => {
    process.env.MAX_SOLVES_PER_USER = "50";

    await saveSolve(12_345, "R U");

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 50 }));
  });

  it("сбой вытеснения не теряет записанную сборку", async () => {
    findMany.mockRejectedValue(new Error("timeout"));

    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });

  it("неудачная запись ничего не вытесняет", async () => {
    create.mockRejectedValue(new Error("connection refused"));

    await saveSolve(12_345, "R U");

    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("saveSolve: идентификатор сборки (#122)", () => {
  it("возвращает идентификатор записанной сборки — по нему её правят и удаляют", async () => {
    create.mockResolvedValue({ id: "0193-abc" });

    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "0193-abc" });
    expect(create.mock.calls[0][0].select).toEqual({ id: true });
  });
});

describe("setSolvePenalty (#122)", () => {
  it("без входа ничего не меняет", async () => {
    auth.mockResolvedValue(null);

    expect((await setSolvePenalty("s1", "plusTwo")).success).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("меняет только свою сборку: владелец — в условии запроса", async () => {
    await setSolvePenalty("s1", "plusTwo");

    expect(updateMany.mock.calls[0][0].where).toEqual({
      id: "s1",
      trainingSession: { userId: "user-1" },
    });
  });

  it("чужая или несуществующая сборка — отказ, а не молчаливый успех", async () => {
    updateMany.mockResolvedValue({ count: 0 });

    expect(await setSolvePenalty("чужая", "dnf")).toEqual({
      success: false,
      error: "Сборка не найдена",
    });
  });

  it.each([
    ["none", { isPlusTwo: false, isDNF: false }],
    ["plusTwo", { isPlusTwo: true, isDNF: false }],
    ["dnf", { isPlusTwo: false, isDNF: true }],
  ] as const)("штраф %s пишет оба флага, и вместе они не ставятся", async (penalty, data) => {
    expect(await setSolvePenalty("s1", penalty)).toEqual({ success: true });
    expect(updateMany.mock.calls[0][0].data).toEqual(data);
  });

  it("неизвестный штраф и мусор вместо идентификатора отклоняются", async () => {
    for (const [id, penalty] of [
      ["s1", "both"],
      ["s1", undefined],
      ["", "dnf"],
      ["x".repeat(65), "dnf"],
      [42, "dnf"],
    ]) {
      const result = await setSolvePenalty(id as string, penalty as "dnf");
      expect(result.success).toBe(false);
    }
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("недоступная база даёт размеченную ошибку, а не исключение", async () => {
    updateMany.mockRejectedValue(new Error("connection refused"));

    expect(await setSolvePenalty("s1", "dnf")).toEqual({
      success: false,
      error: "Не удалось изменить сборку",
    });
  });
});

describe("deleteSolve (#122)", () => {
  beforeEach(() => {
    deleteMany.mockResolvedValue({ count: 1 });
  });

  it("без входа ничего не удаляет", async () => {
    auth.mockResolvedValue(null);

    expect((await deleteSolve("s1")).success).toBe(false);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it("удаляет только свою сборку: владелец — в условии запроса", async () => {
    expect(await deleteSolve("s1")).toEqual({ success: true });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: "s1", trainingSession: { userId: "user-1" } },
    });
  });

  it("чужая или уже удалённая сборка — отказ", async () => {
    deleteMany.mockResolvedValue({ count: 0 });

    expect(await deleteSolve("чужая")).toEqual({ success: false, error: "Сборка не найдена" });
  });

  it("мусор вместо идентификатора отклоняется до базы", async () => {
    expect((await deleteSolve("" as string)).success).toBe(false);
    expect((await deleteSolve(null as unknown as string)).success).toBe(false);
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe("правка сборок: лимит частоты (#122, #126)", () => {
  it("цикл правок упирается в лимит, а сосед его не расходует", async () => {
    let allowed = 0;
    for (let i = 0; i < 200; i++) {
      if ((await setSolvePenalty("s1", "dnf")).success) allowed++;
    }
    expect(allowed).toBeGreaterThan(0);
    expect(allowed).toBeLessThan(200);

    auth.mockResolvedValue({ user: { id: "user-2" } });
    deleteMany.mockResolvedValue({ count: 1 });
    expect(await deleteSolve("s2")).toEqual({ success: true });
  });

  it("правки не съедают лимит записи сборок", async () => {
    for (let i = 0; i < 30; i++) await setSolvePenalty("s1", "dnf");

    expect(await saveSolve(12_345, "R U")).toEqual({ success: true, id: "solve-1" });
  });
});
