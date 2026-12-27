/**
 * Серверное действие — публичная точка входа: его может дёрнуть кто угодно и с
 * чем угодно. Тесты закрепляют три вещи: пишет только от имени сессии, пишет
 * одну строку на урок и не падает, когда база недоступна.
 */

const auth = jest.fn();
const upsert = jest.fn();
const findMany = jest.fn();
const transaction = jest.fn();

jest.mock("@/auth", () => ({ auth: () => auth() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    lessonProgress: {
      upsert: (...args: unknown[]) => upsert(...args),
      findMany: (...args: unknown[]) => findMany(...args),
    },
    $transaction: (...args: unknown[]) => transaction(...args),
  },
}));

import { mergeLessonProgress, saveLessonProgress } from "./progress";
import { getLessonProgressForUser } from "@/lib/lessonProgressDb";
import { LESSONS } from "@/content/lessons";

const lesson = LESSONS[0];
const lastStep = lesson.steps.length - 1;

beforeEach(() => {
  auth.mockReset();
  upsert.mockReset();
  findMany.mockReset();
  transaction.mockReset();
  // Счётчики лимитов — на globalThis, общие для всех тестов файла.
  (globalThis as { rateLimitBuckets?: Map<string, unknown> }).rateLimitBuckets?.clear();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

type Row = { stepIndex: number; completed: boolean };
type PairWhere = { userId_lessonSlug: { userId: string; lessonSlug: string } };

/*
  Псевдобаза: строки по паре «пользователь + урок», а транзакция исполняет
  операции с семантикой SQL — updateMany задевает строку, только когда та
  проходит по where, create на занятой паре бьётся об уникальность. Гонка
  между чтением и записью видна здесь по числам, а не по форме операций.
*/
function fakeDb(initial: Record<string, Row> = {}) {
  const store = new Map(Object.entries(initial));
  const get = (userId: string, lessonSlug: string) => store.get(`${userId}|${lessonSlug}`);

  const findUnique = jest.fn(async (args: { where: PairWhere }) =>
    get(args.where.userId_lessonSlug.userId, args.where.userId_lessonSlug.lessonSlug)
      ? { id: "row-1" }
      : null
  );
  const create = jest.fn(async (args: { data: { userId: string; lessonSlug: string } & Row }) => {
    const { userId, lessonSlug, ...row } = args.data;
    if (get(userId, lessonSlug)) {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    }
    store.set(`${userId}|${lessonSlug}`, row);
  });
  const updateMany = jest.fn(async (args: {
    where: {
      userId?: string;
      lessonSlug?: string;
      userId_lessonSlug?: { userId: string; lessonSlug: string };
      stepIndex?: { lt: number };
      completed?: boolean;
    };
    data: Partial<Row>;
  }) => {
    // Претензия настоящего Prisma, воспроизведённая e2e на CI (#206): updateMany
    // принимает только обычные фильтры, составной ключ пары в where — ошибка
    // валидации. Псевдобаза обязана это требовать, иначе юнит-тесты добро
    // пропускают код, который в бою падает.
    if (args.where.userId_lessonSlug) {
      throw Object.assign(new Error("Unknown argument `userId_lessonSlug`"), {
        name: "PrismaClientValidationError",
      });
    }
    const { userId, lessonSlug } = args.where;
    if (userId === undefined || lessonSlug === undefined) {
      throw Object.assign(new Error("updateMany requires userId and lessonSlug filters"), {
        name: "PrismaClientValidationError",
      });
    }
    const row = get(userId, lessonSlug);
    if (!row) return { count: 0 };
    if (args.where.stepIndex && !(row.stepIndex < args.where.stepIndex.lt)) return { count: 0 };
    if (args.where.completed !== undefined && row.completed !== args.where.completed) {
      return { count: 0 };
    }
    store.set(`${userId}|${lessonSlug}`, { ...row, ...args.data });
    return { count: 1 };
  });
  // Так перенос писал до #206: одна безусловная запись на урок. Псевдобаза
  // понимает и массив старых операций — тесты на гонку краснеют данными, а
  // не формой вызовов, и зеленеют на условных записях.
  const upsert = jest.fn(async (args: {
    where: PairWhere;
    create: { userId: string; lessonSlug: string } & Row;
    update: Partial<Row>;
  }) => {
    const pair = args.where.userId_lessonSlug;
    const existing = get(pair.userId, pair.lessonSlug);
    store.set(
      `${pair.userId}|${pair.lessonSlug}`,
      existing
        ? { ...existing, ...args.update }
        : { stepIndex: args.create.stepIndex, completed: args.create.completed }
    );
  });

  // Новый код передаёт колбэк интерактивной транзакции, код до #206 — массив
  // операций upsert'ов; исполняем обе формы.
  async function run(arg: unknown) {
    if (typeof arg === "function") {
      return (arg as (client: unknown) => unknown)({ lessonProgress: { findUnique, create, updateMany, upsert } });
    }
    for (const op of (arg as { upsert: Parameters<typeof upsert>[0] }[]) ?? []) {
      await upsert(op.upsert);
    }
    return arg;
  }

  return { store, findUnique, create, updateMany, upsert, run };
}

describe("saveLessonProgress", () => {
  it("без входа ничего не пишет", async () => {
    auth.mockResolvedValue(null);

    const result = await saveLessonProgress(lesson.slug, 1, false);

    expect(result.success).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("пишет от имени текущей сессии, одной строкой на пару «пользователь + урок»", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockResolvedValue({});

    const result = await saveLessonProgress(lesson.slug, 1, false);

    expect(result).toEqual({ success: true });
    expect(upsert).toHaveBeenCalledWith({
      where: { userId_lessonSlug: { userId: "user-1", lessonSlug: lesson.slug } },
      create: { userId: "user-1", lessonSlug: lesson.slug, stepIndex: 1, completed: false },
      update: { stepIndex: 1 },
    });
  });

  it("завершение ставит отметку, а незавершённый шаг её не снимает", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockResolvedValue({});

    await saveLessonProgress(lesson.slug, lastStep, true);
    expect(upsert.mock.calls[0][0].update).toEqual({ stepIndex: lastStep, completed: true });

    await saveLessonProgress(lesson.slug, 0, false);
    // Нет поля completed — нет и способа сбросить отметку повторным проходом.
    expect(upsert.mock.calls[1][0].update).toEqual({ stepIndex: 0 });
  });

  it("не принимает неизвестный урок", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });

    const result = await saveLessonProgress("no-such-lesson", 0, true);

    expect(result.success).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("не принимает мусор вместо шага", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });

    for (const bad of [-1, 1.5, Number.NaN, "1" as unknown as number]) {
      expect((await saveLessonProgress(lesson.slug, bad, false)).success).toBe(false);
    }
    expect(
      (await saveLessonProgress(lesson.slug, 0, "true" as unknown as boolean)).success
    ).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("шаг за пределами урока прижимается к последнему", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockResolvedValue({});

    await saveLessonProgress(lesson.slug, 999, false);

    expect(upsert.mock.calls[0][0].create.stepIndex).toBe(lastStep);
  });

  it("недоступная база даёт размеченную ошибку, а не исключение", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockRejectedValue(new Error("connection refused"));

    const result = await saveLessonProgress(lesson.slug, 1, false);

    expect(result).toEqual({ success: false, error: expect.any(String) });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("getLessonProgressForUser", () => {
  it("читает только строки этого пользователя и раскладывает по урокам", async () => {
    findMany.mockResolvedValue([
      { lessonSlug: lesson.slug, stepIndex: 2, completed: true },
      { lessonSlug: "removed-lesson", stepIndex: 1, completed: false },
    ]);

    const progress = await getLessonProgressForUser("user-1");

    expect(findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
    expect(progress).toEqual({ [lesson.slug]: { stepIndex: 2, completed: true } });
  });

  it("недоступная база даёт пустой прогресс, а не пятисотку", async () => {
    findMany.mockRejectedValue(new Error("connection refused"));

    await expect(getLessonProgressForUser("user-1")).resolves.toEqual({});
    expect(console.error).toHaveBeenCalled();
  });
});

describe("mergeLessonProgress — прогресс анонима в аккаунт при входе", () => {
  const other = LESSONS[1];

  /** Аккаунт user-1 с такими строками; чтение переноса видит те же строки. */
  function signedIn(rows: { lessonSlug: string; stepIndex: number; completed: boolean }[]) {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    findMany.mockResolvedValue(rows);
    // Массив старых операций (перенос до #206) должен быть узнаваем псевдобазой.
    upsert.mockImplementation((args: unknown) => ({ upsert: args }));
    const db = fakeDb(
      Object.fromEntries(
        rows.map((r) => [`user-1|${r.lessonSlug}`, { stepIndex: r.stepIndex, completed: r.completed }])
      )
    );
    transaction.mockImplementation((arg: unknown) => db.run(arg));
    return db;
  }

  it("без входа ничего не читает и не пишет", async () => {
    auth.mockResolvedValue(null);

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 1, completed: false } });

    expect(result.success).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("пустой базе достаётся всё, что прошёл аноним, от имени текущей сессии", async () => {
    const db = signedIn([]);

    const result = await mergeLessonProgress({
      [lesson.slug]: { stepIndex: 1, completed: false },
      [other.slug]: { stepIndex: 0, completed: true },
    });

    expect(result).toEqual({ success: true, written: 2 });
    expect(findMany.mock.calls[0][0].where.userId).toBe("user-1");
    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 1, completed: false });
    expect(db.store.get(`user-1|${other.slug}`)).toEqual({ stepIndex: 0, completed: true });
  });

  it("аккаунт, где урок пройден дальше, назад не откатывается", async () => {
    const db = signedIn([{ lessonSlug: lesson.slug, stepIndex: 3, completed: true }]);

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 1, completed: false } });

    expect(result).toEqual({ success: true, written: 0 });
    expect(transaction).not.toHaveBeenCalled();
    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 3, completed: true });
  });

  it("пишет слитую запись: больший шаг из базы и отметку анонима", async () => {
    const db = signedIn([{ lessonSlug: lesson.slug, stepIndex: 3, completed: false }]);

    await mergeLessonProgress({ [lesson.slug]: { stepIndex: 1, completed: true } });

    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 3, completed: true });
    expect(db.create).not.toHaveBeenCalled();
  });

  it("незавершённая запись не несёт поля completed — снять отметку нечем", async () => {
    const db = signedIn([{ lessonSlug: lesson.slug, stepIndex: 0, completed: false }]);

    await mergeLessonProgress({ [lesson.slug]: { stepIndex: 2, completed: false } });

    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 2, completed: false });
    // completed: false не встречается ни в одной записи: способа снять отметку нет.
    for (const [args] of db.updateMany.mock.calls) {
      expect(args.data).not.toHaveProperty("completed", false);
    }
  });

  it("мусор и неизвестные уроки отбрасываются, база не трогается", async () => {
    signedIn([]);

    const junk = [null, "строка", [1, 2], { "no-such-lesson": { stepIndex: 1, completed: true } }];
    for (const bad of junk) {
      expect(await mergeLessonProgress(bad)).toEqual({ success: true, written: 0 });
    }
    expect(findMany).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("шаг за пределами урока прижимается к последнему", async () => {
    const db = signedIn([]);

    await mergeLessonProgress({ [lesson.slug]: { stepIndex: 999, completed: false } });

    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: lastStep, completed: false });
  });

  it("недоступная при чтении база — размеченная ошибка и ни одной записи", async () => {
    signedIn([]);
    findMany.mockRejectedValue(new Error("connection refused"));

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 1, completed: false } });

    // Прочитать не вышло — писать вслепую нельзя: так можно откатить прогресс,
    // который в базе дальше локального.
    expect(result).toEqual({ success: false, error: expect.any(String) });
    expect(transaction).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("сбой записи — размеченная ошибка, а не исключение", async () => {
    signedIn([]);
    transaction.mockRejectedValue(new Error("deadlock"));

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 1, completed: false } });

    expect(result).toEqual({ success: false, error: expect.any(String) });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("mergeLessonProgress: гонка чтения и записи (#206)", () => {
  /*
    Порядок операций из ишью: в аккаунте записан шаг 1, с клиента приходит 2,
    между чтением переноса и его записью другая вкладка того же аккаунта
    успешно сохраняет шаг 4. Перенос обязан оставить 4 — атомарно сохранить
    максимум текущего и входящего шага, не сняв отметку соседки.
  */

  function signedInWith(lessonSlug: string, stored: { stepIndex: number; completed: boolean } | null) {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    findMany.mockResolvedValue(stored ? [{ lessonSlug, ...stored }] : []);
    // Старый перенос собирал массив операций через модульный upsert — пусть и он
    // будет узнаваем псевдобазой, чтобы краснеть откатом шага, а не формой вызова.
    upsert.mockImplementation((args: unknown) => ({ upsert: args }));
    const db = fakeDb(stored ? { [`user-1|${lessonSlug}`]: stored } : {});
    transaction.mockImplementation((arg: unknown) => db.run(arg));
    return db;
  }

  it("не откатывает шаг, успешно сохранённый вкладкой между чтением и записью", async () => {
    const db = signedInWith(lesson.slug, { stepIndex: 1, completed: false });
    // Соседка сохраняет 4 уже после того, как перенос прочитал 1, но до его записи.
    transaction.mockImplementation(async (arg: unknown) => {
      db.store.set(`user-1|${lesson.slug}`, { stepIndex: 4, completed: true });
      return db.run(arg);
    });

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 2, completed: false } });

    expect(result).toEqual({ success: true, written: 1 });
    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 4, completed: true });
  });

  it("не перезаписывает меньшей строкой запись, созданную параллельно с переносом", async () => {
    const db = signedInWith(lesson.slug, null);
    // Строки не было при чтении; её успела создать вкладка до транзакции переноса.
    transaction.mockImplementation(async (arg: unknown) => {
      db.store.set(`user-1|${lesson.slug}`, { stepIndex: 4, completed: true });
      return db.run(arg);
    });

    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 2, completed: false } });

    expect(result).toEqual({ success: true, written: 1 });
    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 4, completed: true });
    // Строка уже есть — создавать нечего, и переписывать её тоже нечем.
    expect(db.create).not.toHaveBeenCalled();
  });

  it("взрослый шаг из базы доживает до ответа, а отметка анонима доставляется", async () => {
    const db = signedInWith(lesson.slug, { stepIndex: 1, completed: false });
    transaction.mockImplementation(async (arg: unknown) => {
      db.store.set(`user-1|${lesson.slug}`, { stepIndex: 4, completed: false });
      return db.run(arg);
    });

    // Аноним завершил урок на шаге 2 — отметка должна дописаться и к шагу 4.
    const result = await mergeLessonProgress({ [lesson.slug]: { stepIndex: 2, completed: true } });

    expect(result.success).toBe(true);
    expect(db.store.get(`user-1|${lesson.slug}`)).toEqual({ stepIndex: 4, completed: true });
  });
});

describe("saveLessonProgress: осознанный возврат к предыдущему шагу (#206)", () => {
  it("обычное сохранение пишет меньший шаг без условий — закладка следует за человеком", async () => {
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockResolvedValue({});

    await saveLessonProgress(lesson.slug, 0, false);

    // Никаких условных записей здесь нет по замыслу: человек вправе вернуться
    // к началу пройденного урока, и это не гонка, а его решение (#206).
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { stepIndex: 0 },
      })
    );
  });
});

describe("лимиты частоты прогресса (#126)", () => {
  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upsert.mockResolvedValue({});
    findMany.mockResolvedValue([]);
    transaction.mockImplementation(async (ops: unknown[]) => ops);
  });

  it("сохранение места в уроке: 120 в минуту проходят, дальше отказ без записи", async () => {
    for (let i = 0; i < 120; i++) {
      expect(await saveLessonProgress(lesson.slug, 1, false)).toEqual({ success: true });
    }

    const result = await saveLessonProgress(lesson.slug, 1, false);

    expect(result).toEqual({
      success: false,
      error: expect.stringMatching(/^Слишком часто — попробуйте через \d+ с$/),
    });
    expect(upsert).toHaveBeenCalledTimes(120);
  });

  it("перенос прогресса: десять в минуту, одиннадцатый не читает базу", async () => {
    const local = { [lesson.slug]: { stepIndex: 1, completed: false } };
    for (let i = 0; i < 10; i++) expect((await mergeLessonProgress(local)).success).toBe(true);

    const result = await mergeLessonProgress(local);

    expect(result.success).toBe(false);
    expect(findMany).toHaveBeenCalledTimes(10);
  });

  it("лимит у каждого свой", async () => {
    for (let i = 0; i < 120; i++) await saveLessonProgress(lesson.slug, 1, false);

    auth.mockResolvedValue({ user: { id: "user-2" } });
    expect(await saveLessonProgress(lesson.slug, 1, false)).toEqual({ success: true });
  });
});
