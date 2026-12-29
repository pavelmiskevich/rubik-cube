const findMany = jest.fn();
const groupBy = jest.fn();
const count = jest.fn();
const aggregate = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    solve: {
      findMany: (...args: unknown[]) => findMany(...args),
      groupBy: (...args: unknown[]) => groupBy(...args),
      count: (...args: unknown[]) => count(...args),
      aggregate: (...args: unknown[]) => aggregate(...args),
    },
  },
}));

import {
  getSolveLessonSlugsForUser,
  getSolveSummaryForUser,
  getSolvesForUser,
  toSolveResults,
} from "./solves";
import { DNF } from "./statistics";

beforeEach(() => {
  findMany.mockReset();
  groupBy.mockReset();
  count.mockReset();
  aggregate.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("отображение строк базы в доменную модель", () => {
  it("переносит идентификатор, время, флаги и момент сборки", () => {
    const at = new Date("2026-11-28T01:22:00Z");
    expect(
      toSolveResults([
        { id: "a", timeMs: 12450, isDNF: false, isPlusTwo: true, createdAt: at },
        { id: "b", timeMs: 9800, isDNF: true, isPlusTwo: false, createdAt: at },
      ])
    ).toEqual([
      { id: "a", timeMs: 12450, isDNF: false, isPlusTwo: true, createdAt: at },
      { id: "b", timeMs: 9800, isDNF: true, isPlusTwo: false, createdAt: at },
    ]);
  });

  it("на пустом списке возвращает пустой", () => {
    expect(toSolveResults([])).toEqual([]);
  });
});

describe("getSolvesForUser", () => {
  const rows = [
    { id: "new", timeMs: 9000, isDNF: false, isPlusTwo: false, createdAt: new Date(2) },
    { id: "old", timeMs: 11000, isDNF: false, isPlusTwo: false, createdAt: new Date(1) },
  ];

  it("берёт из базы момент сборки — по нему подписаны списки", async () => {
    findMany.mockResolvedValue(rows);

    const solves = await getSolvesForUser("user-1");

    expect(findMany.mock.calls[0][0].select).toMatchObject({ createdAt: true });
    expect(solves.map((solve) => solve.createdAt)).toEqual([new Date(1), new Date(2)]);
  });

  it("без урока читает все сборки пользователя, включая свободные, и отдаёт их по порядку", async () => {
    findMany.mockResolvedValue(rows);

    const solves = await getSolvesForUser("user-1");

    expect(findMany.mock.calls[0][0].where).toEqual({ trainingSession: { userId: "user-1" } });
    expect(solves.map((solve) => solve.id)).toEqual(["old", "new"]);
  });

  it("с уроком читает только сборки этого урока", async () => {
    findMany.mockResolvedValue(rows);

    await getSolvesForUser("user-1", { lessonSlug: "pairs" });

    expect(findMany.mock.calls[0][0].where).toEqual({
      trainingSession: { userId: "user-1" },
      lessonSlug: "pairs",
    });
  });

  it("порядок выдачи стабилен и при одинаковом createdAt (#223)", async () => {
    findMany.mockResolvedValue(rows);

    await getSolvesForUser("user-1");

    // Без вторичной сортировки Postgres на совпавшей миллисекунде может
    // переставить строки после правки любой из них — и окно Ao5/Ao12 сдвинется.
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
  });

  it("недоступная база — списка нет, пустая история не притворяется (#185)", async () => {
    findMany.mockRejectedValue(new Error("connection refused"));

    await expect(getSolvesForUser("user-1", { lessonSlug: "pairs" })).resolves.toBeNull();
    expect(console.error).toHaveBeenCalled();
  });

  it("список не прочитался, сводка считает — сводка при своём числе (#185)", async () => {
    findMany.mockRejectedValue(new Error("connection refused"));
    count.mockResolvedValue(5);
    aggregate.mockImplementation(({ where }) =>
      Promise.resolve({ _min: { timeMs: where.isPlusTwo ? null : 9000 } })
    );

    await expect(getSolvesForUser("user-1")).resolves.toBeNull();
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 5, best: 9000 });
  });
});

describe("getSolveLessonSlugsForUser", () => {
  it("читает уроки только этого пользователя, по одному, без свободных сборок", async () => {
    groupBy.mockResolvedValue([{ lessonSlug: "pairs" }, { lessonSlug: "two-look" }]);

    const slugs = await getSolveLessonSlugsForUser("user-1");

    // groupBy, а не findMany с distinct: distinct Prisma делает в памяти,
    // вытягивая из базы каждую размеченную сборку человека.
    expect(groupBy).toHaveBeenCalledWith({
      by: ["lessonSlug"],
      where: { trainingSession: { userId: "user-1" }, lessonSlug: { not: null } },
    });
    expect(findMany).not.toHaveBeenCalled();
    expect(slugs).toEqual(["pairs", "two-look"]);
  });

  it("недоступная база — отметка null, а не пустой выбор: сбой не должен притворяться «нет уроков» (#185)", async () => {
    groupBy.mockRejectedValue(new Error("connection refused"));

    // Пустой массив на сбое страница читает как «уроков нет» и молча
    // подменяет запрошенный урок «всеми сборками» — тот же дефект, что
    // #185 чинит для списка и сводки.
    await expect(getSolveLessonSlugsForUser("user-1")).resolves.toBeNull();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("getSolveSummaryForUser", () => {
  /** Ответ aggregate: минимальное время среди сборок, подошедших под where. */
  function minima(clean: number | null, plusTwo: number | null) {
    aggregate.mockImplementation(({ where }) =>
      Promise.resolve({ _min: { timeMs: where.isPlusTwo ? plusTwo : clean } })
    );
  }

  it("считает все сборки, а не выборку из двухсот последних", async () => {
    count.mockResolvedValue(205);
    minima(9000, null);

    const summary = await getSolveSummaryForUser("user-1");

    expect(count).toHaveBeenCalledWith({ where: { trainingSession: { userId: "user-1" } } });
    expect(summary?.total).toBe(205);
  });

  it("лучшее время ищет среди сборок без DNF", async () => {
    count.mockResolvedValue(3);
    minima(9000, null);

    await getSolveSummaryForUser("user-1");

    for (const [args] of aggregate.mock.calls) {
      expect(args.where).toMatchObject({ trainingSession: { userId: "user-1" }, isDNF: false });
      expect(args._min).toEqual({ timeMs: true });
    }
  });

  it("штраф +2 прибавляется до сравнения", async () => {
    count.mockResolvedValue(2);
    // 8.50 с +2 — это 10.50, хуже чистых 9.00.
    minima(9000, 8500);
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 2, best: 9000 });

    // А 6.50 с +2 — 8.50, лучше чистых 9.00.
    minima(9000, 6500);
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 2, best: 8500 });
  });

  it("лучшее время — сборка с +2, если чистых нет", async () => {
    count.mockResolvedValue(1);
    minima(null, 9000);
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 1, best: 11000 });
  });

  it("одни DNF — лучшее тоже DNF", async () => {
    count.mockResolvedValue(2);
    minima(null, null);
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 2, best: DNF });
  });

  it("без сборок лучшего нет", async () => {
    count.mockResolvedValue(0);
    minima(null, null);
    await expect(getSolveSummaryForUser("user-1")).resolves.toEqual({ total: 0, best: null });
  });

  it("с уроком считает только сборки этого урока", async () => {
    count.mockResolvedValue(1);
    minima(9000, null);

    await getSolveSummaryForUser("user-1", { lessonSlug: "pairs" });

    expect(count.mock.calls[0][0].where).toEqual({
      trainingSession: { userId: "user-1" },
      lessonSlug: "pairs",
    });
    for (const [args] of aggregate.mock.calls) {
      expect(args.where).toMatchObject({ lessonSlug: "pairs" });
    }
  });

  it("недоступная база — сводки нет, а не пятисотка", async () => {
    count.mockRejectedValue(new Error("connection refused"));
    minima(9000, null);

    await expect(getSolveSummaryForUser("user-1")).resolves.toBeNull();
    expect(console.error).toHaveBeenCalled();
  });
});
