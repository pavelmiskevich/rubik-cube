/**
 * Вход по паролю — `authorize` провайдера Credentials. NextAuth под Jest не
 * поднимается: мок конструктора перехватывает конфигурацию, и тест вызывает
 * ровно ту функцию, что стоит в провайдере. Закрепляется то, чего не видно
 * снаружи: ответ не выдаёт, зарегистрирован ли адрес, ни результатом, ни
 * работой bcrypt, а пароль не утекает в токен. И лимит неудач (#101): он
 * стоит здесь, а не в форме, потому что адрес входа библиотеки принимает
 * запросы и напрямую. Счётчики живут в памяти модуля — у каждого теста свой
 * адрес клиента.
 */

import type { NextAuthConfig } from "next-auth";
import { runSessionCheck } from "./lib/sessionRefresh";

const findUnique = jest.fn();
const compare = jest.fn();
const headers = jest.fn();
const jwtDecode = jest.fn();

class MockCredentialsSignin extends Error {
  code = "credentials";
}

let captured: NextAuthConfig | undefined;

jest.mock("next-auth", () => ({
  __esModule: true,
  default: (config: NextAuthConfig) => {
    captured = config;
    return { handlers: {}, signIn: jest.fn(), signOut: jest.fn(), auth: jest.fn() };
  },
  CredentialsSignin: MockCredentialsSignin,
}));
jest.mock("next-auth/jwt", () => ({ decode: (...args: unknown[]) => jwtDecode(...args) }));
jest.mock("next/headers", () => ({ headers: () => headers() }));
jest.mock("next-auth/providers/google", () => ({ __esModule: true, default: { id: "google" } }));
jest.mock("next-auth/providers/credentials", () => ({
  __esModule: true,
  default: (options: object) => ({ id: "credentials", type: "credentials", ...options }),
}));
jest.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}));
jest.mock("bcryptjs", () => ({
  __esModule: true,
  default: { compare: (...args: unknown[]) => compare(...args) },
}));

import "./auth";

type Authorize = (credentials: Record<string, unknown> | undefined) => Promise<unknown>;

function authorize(credentials: Record<string, unknown> | undefined) {
  const provider = captured!.providers.find(
    (p) => typeof p === "object" && "id" in p && p.id === "credentials"
  ) as unknown as { authorize: Authorize };
  return provider.authorize(credentials);
}

const HASH = "$2b$12$hash-of-the-real-password-for-tests-only-000000000000";

const storedUser = {
  sessionVersion: 3,
  id: "user-1",
  name: "Иван",
  email: "ivan@example.com",
  password: HASH,
  image: null,
};

/** Хеш, с которым сравнивали пароль в последнем вызове bcrypt.compare. */
const comparedHash = () => compare.mock.calls.at(-1)?.[1];

let testNo = 0;

beforeEach(() => {
  findUnique.mockReset();
  compare.mockReset();
  compare.mockResolvedValue(false);
  headers.mockResolvedValue(new Headers({ "x-forwarded-for": `203.0.113.${++testNo}` }));
});

const fromIp = (ip: string) => headers.mockResolvedValue(new Headers({ "x-forwarded-for": ip }));

describe("authorize: нормализация email", () => {
  it.each([
    ["как есть", "ivan@example.com"],
    ["заглавные буквы", "Ivan@Example.COM"],
    ["пробелы по краям", "  ivan@example.com\t"],
    ["и то и другое", "  IVAN@EXAMPLE.COM "],
  ])("%s — ищется ivan@example.com", async (_name, email) => {
    findUnique.mockResolvedValue(null);

    await authorize({ email, password: "secret1" });

    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: "ivan@example.com" } })
    );
  });

  it("пароль не нормализуется: пробелы и регистр — часть пароля", async () => {
    findUnique.mockResolvedValue(storedUser);

    await authorize({ email: "ivan@example.com", password: " Secret1 " });

    expect(compare).toHaveBeenCalledWith(" Secret1 ", HASH);
  });
});

describe("authorize: неизвестный адрес неотличим от неверного пароля", () => {
  it("несуществующий адрес тоже проходит bcrypt.compare — с фиктивным хешем", async () => {
    findUnique.mockResolvedValue(null);

    const result = await authorize({ email: "nobody@example.com", password: "secret1" });

    expect(result).toBeNull();
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare.mock.calls[0][0]).toBe("secret1");
  });

  it("аккаунт без пароля (вход через Google) тоже проходит сравнение с фиктивным хешем", async () => {
    findUnique.mockResolvedValue({ ...storedUser, password: null });

    const result = await authorize({ email: "ivan@example.com", password: "secret1" });

    expect(result).toBeNull();
    expect(compare).toHaveBeenCalledTimes(1);
    expect(comparedHash()).not.toBeNull();
  });

  it("фиктивный хеш — настоящий bcrypt-хеш с той же стоимостью 12", async () => {
    findUnique.mockResolvedValue(null);
    await authorize({ email: "nobody@example.com", password: "secret1" });
    const dummy = comparedHash();

    // Битый хеш bcrypt отбрасывает сразу, без хеширования, и быстрый ответ
    // выдал бы, что адреса нет. Стоимость должна совпадать с хешами
    // регистрации (bcrypt.hash(password, 12)), иначе время всё равно разное.
    const realBcrypt = jest.requireActual<typeof import("bcryptjs")>("bcryptjs");
    expect(dummy).toHaveLength(60);
    expect(realBcrypt.getRounds(dummy)).toBe(12);
    await expect(realBcrypt.compare("secret1", dummy)).resolves.toBe(false);
  });

  it.each([
    ["несуществующий адрес", null],
    ["аккаунт без пароля", { ...storedUser, password: null }],
    ["неверный пароль", storedUser],
  ])("%s: null и ровно одно сравнение bcrypt", async (_name, user) => {
    findUnique.mockResolvedValue(user);

    const result = await authorize({ email: "ivan@example.com", password: "wrong-pass" });

    expect(result).toBeNull();
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare.mock.calls[0][0]).toBe("wrong-pass");
  });
});

describe("authorize: верный пароль", () => {
  it("возвращает пользователя без поля password — хеш не попадает в токен", async () => {
    findUnique.mockResolvedValue(storedUser);
    compare.mockResolvedValue(true);

    const result = await authorize({ email: "ivan@example.com", password: "secret1" });

    expect(compare).toHaveBeenCalledWith("secret1", HASH);
    expect(result).toEqual({
      sessionVersion: 3,
      id: "user-1",
      name: "Иван",
      email: "ivan@example.com",
      image: null,
    });
    expect(result).not.toHaveProperty("password");
  });

  it("пароль запрашивается явно: глобально он исключён из выборок Prisma", async () => {
    findUnique.mockResolvedValue(null);

    await authorize({ email: "ivan@example.com", password: "secret1" });

    expect(findUnique.mock.calls[0][0].select).toMatchObject({ id: true, password: true });
  });
});

describe("authorize: неполные учётные данные", () => {
  it.each([
    ["без учётных данных", undefined],
    ["без email", { password: "secret1" }],
    ["без пароля", { email: "ivan@example.com" }],
    ["пустой email", { email: "", password: "secret1" }],
    ["пустой пароль", { email: "ivan@example.com", password: "" }],
  ])("%s — null без обращения к базе", async (_name, credentials) => {
    const result = await authorize(credentials);

    expect(result).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe("authorize: границы те же, что у регистрации (#117)", () => {
  const emailOf = (n: number) => `${"a".repeat(n - "@example.com".length)}@example.com`;

  it.each([
    ["email из 255 символов", { email: emailOf(255), password: "secret1" }],
    ["пароль из 73 байт", { email: "ivan@example.com", password: "p".repeat(73) }],
    ["пароль из 37 русских букв — 74 байта", { email: "ivan@example.com", password: "п".repeat(37) }],
    ["не строки", { email: ["ivan@example.com"], password: { length: 1 } }],
  ])("%s — null без базы и bcrypt", async (_name, credentials) => {
    const result = await authorize(credentials);

    expect(result).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
  });

  it("пароль, совпадающий с настоящим в первых 72 байтах, не входит", async () => {
    // Настоящий bcrypt принял бы такой пароль: хвост после 72-го байта он
    // отбрасывает. Проверка длины не пускает запрос до сравнения вовсе.
    findUnique.mockResolvedValue(storedUser);
    compare.mockResolvedValue(true);

    const result = await authorize({ email: "ivan@example.com", password: `${"p".repeat(72)}хвост` });

    expect(result).toBeNull();
    expect(compare).not.toHaveBeenCalled();
  });

  it.each([
    ["email из 254 символов", { email: emailOf(254), password: "secret1" }],
    ["пароль из 72 байт", { email: "ivan@example.com", password: "п".repeat(36) }],
    ["пароль короче нового минимума — аккаунты прежних правил", { email: "ivan@example.com", password: "secret" }],
  ])("%s — доходит до проверки пароля", async (_name, credentials) => {
    findUnique.mockResolvedValue(storedUser);
    compare.mockResolvedValue(true);

    const result = await authorize(credentials);

    expect(compare).toHaveBeenCalledWith(credentials.password, HASH);
    expect(result).toEqual(expect.objectContaining({ id: "user-1" }));
  });
});

describe("authorize: лимит неудач", () => {
  const wrong = { email: "ivan@example.com", password: "wrong-pass" };

  it("пятая неудача — дальше отказ с кодом rate_limited, без базы и bcrypt", async () => {
    findUnique.mockResolvedValue(storedUser);
    for (let i = 0; i < 5; i++) await expect(authorize(wrong)).resolves.toBeNull();
    findUnique.mockClear();
    compare.mockClear();

    await expect(authorize(wrong)).rejects.toMatchObject({ code: "rate_limited" });
    expect(findUnique).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
  });

  it("заблокирован и верный пароль: иначе подбор просто продолжился бы", async () => {
    findUnique.mockResolvedValue(storedUser);
    for (let i = 0; i < 5; i++) await authorize(wrong);
    compare.mockResolvedValue(true);

    await expect(authorize({ ...wrong, password: "secret1" })).rejects.toMatchObject({
      code: "rate_limited",
    });
  });

  it("неизвестный адрес расходует лимит так же, как неверный пароль", async () => {
    findUnique.mockResolvedValue(null);
    for (let i = 0; i < 5; i++) await authorize({ email: "nobody@example.com", password: "x" });

    await expect(authorize({ email: "nobody@example.com", password: "x" })).rejects.toMatchObject({
      code: "rate_limited",
    });
  });

  it("верный пароль лимит не расходует: десятки входов подряд проходят", async () => {
    findUnique.mockResolvedValue(storedUser);
    compare.mockResolvedValue(true);

    for (let i = 0; i < 30; i++) {
      await expect(authorize({ email: "ivan@example.com", password: "secret1" })).resolves.toMatchObject({
        id: "user-1",
      });
    }
  });

  it("верный пароль сбрасывает счётчик неудач этой почты", async () => {
    findUnique.mockResolvedValue(storedUser);
    for (let i = 0; i < 4; i++) await authorize(wrong);
    compare.mockResolvedValueOnce(true);
    await authorize({ ...wrong, password: "secret1" });

    for (let i = 0; i < 4; i++) await expect(authorize(wrong)).resolves.toBeNull();
  });

  it("соседи за тем же адресом с другой почтой входят", async () => {
    fromIp("198.51.100.200");
    findUnique.mockResolvedValue(storedUser);
    for (let i = 0; i < 5; i++) await authorize(wrong);
    compare.mockResolvedValue(true);

    await expect(authorize({ email: "maria@example.com", password: "secret1" })).resolves.toMatchObject({
      id: "user-1",
    });
  });

  it("email нормализуется до подсчёта: регистр и пробелы не дают обойти лимит", async () => {
    findUnique.mockResolvedValue(storedUser);
    const variants = ["ivan@example.com", "IVAN@example.com", " Ivan@Example.com", "ivan@EXAMPLE.COM ", "IvAn@example.com"];
    for (const email of variants) await authorize({ email, password: "wrong-pass" });

    await expect(authorize(wrong)).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("неполные учётные данные лимит не расходуют", async () => {
    for (let i = 0; i < 10; i++) await authorize({ email: "ivan@example.com" });
    findUnique.mockResolvedValue(storedUser);

    await expect(authorize(wrong)).resolves.toBeNull();
  });
});

describe("authorize: волна параллельных попыток (#214)", () => {
  /*
    Пока попытка проверяет пароль, она ещё не записала неудачу — и вся волна
    проходит лимит, пока не ответит первая база. База здесь отвечает не сразу
    (setImmediate — как ~250–400 мс на bcrypt), чтобы волна была настоящей.
  */
  beforeEach(() => {
    findUnique.mockImplementation(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return storedUser;
    });
  });

  it("двадцать параллельных попыток с неверным паролем: до базы доходит пять", async () => {
    const wave = Array.from({ length: 20 }, () =>
      authorize({ email: "ivan@example.com", password: "wrong-pass" })
    );

    const results = await Promise.allSettled(wave);

    expect(findUnique).toHaveBeenCalledTimes(5);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(15);
    for (const attempt of rejected) expect(attempt.reason).toMatchObject({ code: "rate_limited" });
  });

  it("перебор разных почт с одного адреса: до базы доходит пятьдесят", async () => {
    fromIp("198.51.100.214");
    const wave = Array.from({ length: 55 }, (_, i) =>
      authorize({ email: `user${i}@example.com`, password: "wrong-pass" })
    );

    const results = await Promise.allSettled(wave);

    expect(findUnique).toHaveBeenCalledTimes(50);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(5);
  });

  it("верный пароль: одновременно не больше пяти проверок и после волны вход свободен", async () => {
    compare.mockResolvedValue(true);
    const wave = Array.from({ length: 10 }, () =>
      authorize({ email: "ivan@example.com", password: "secret1" })
    );

    const results = await Promise.allSettled(wave);

    // bcrypt стоит того же места в лимите, что и неудача: иначе волна
    // правильных паролей так же грузила бы поток событий.
    expect(findUnique).toHaveBeenCalledTimes(5);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(5);
    // успешные попытки не оставляют после себя ни неудач, ни занятых мест
    await expect(
      authorize({ email: "ivan@example.com", password: "secret1" })
    ).resolves.toMatchObject({ id: "user-1" });
  });

  it("сбой базы освобождает занятые места: лимит не расходуется впустую", async () => {
    findUnique.mockImplementation(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      throw new Error("база не отвечает");
    });
    const attempt = () => authorize({ email: "ivan@example.com", password: "secret1" });
    for (let i = 0; i < 5; i++) await expect(attempt()).rejects.toThrow("база не отвечает");

    findUnique.mockResolvedValue(storedUser);
    compare.mockResolvedValue(true);

    await expect(attempt()).resolves.toMatchObject({ id: "user-1" });
  });
});

describe("конфигурация и колбэки сессии", () => {
  beforeEach(() => {
    jwtDecode.mockReset();
    findUnique.mockReset();
  });

  it("страницы входа и ошибок ведут на /login", () => {
    expect(captured!.pages).toEqual({ signIn: "/login", error: "/login" });
  });

  it("jwt.decode проверяет версию сессии и наличие аккаунта в базе", async () => {
    const decode = captured!.jwt!.decode! as (params: object) => Promise<object | null>;
    const token = { sub: storedUser.id, sessionVersion: 3, signedInAt: 12345 };

    jwtDecode.mockResolvedValueOnce(null);
    await expect(decode({ token: "empty" })).resolves.toBeNull();
    expect(findUnique).not.toHaveBeenCalled();

    jwtDecode.mockResolvedValueOnce({ sessionVersion: 3 });
    await expect(decode({ token: "no-sub" })).resolves.toBeNull();
    expect(findUnique).not.toHaveBeenCalled();

    jwtDecode.mockResolvedValueOnce(token);
    findUnique.mockResolvedValueOnce({ sessionVersion: 3 });
    await expect(decode({ token: "valid" })).resolves.toEqual(token);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: storedUser.id },
      select: { sessionVersion: true },
    });

    jwtDecode.mockResolvedValueOnce(token);
    findUnique.mockResolvedValueOnce({ sessionVersion: 4 });
    await expect(decode({ token: "revoked" })).resolves.toBeNull();

    jwtDecode.mockResolvedValueOnce(token);
    findUnique.mockResolvedValueOnce(null);
    await expect(decode({ token: "deleted" })).resolves.toBeNull();

    // Токены, выпущенные до миграции (без sessionVersion), действуют при версии 0
    // и отклоняются после первого отзыва.
    const legacy = { sub: storedUser.id };
    jwtDecode.mockResolvedValueOnce(legacy);
    findUnique.mockResolvedValueOnce({ sessionVersion: 0 });
    await expect(decode({ token: "legacy-ok" })).resolves.toEqual(legacy);

    jwtDecode.mockResolvedValueOnce(legacy);
    findUnique.mockResolvedValueOnce({ sessionVersion: 1 });
    await expect(decode({ token: "legacy-revoked" })).resolves.toBeNull();
  });

  it("jwt.decode помечает сбой БД и не путает его с отзывом или битым JWT (#125)", async () => {
    const decode = captured!.jwt!.decode! as (params: object) => Promise<object | null>;
    const token = { sub: storedUser.id, sessionVersion: 3, signedInAt: 12345 };
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      jwtDecode.mockResolvedValueOnce(token);
      findUnique.mockRejectedValueOnce(new Error("query timeout"));
      const failed = await runSessionCheck(() => decode({ token: "db-timeout" }));
      expect(failed).toEqual({ result: null, storeUnavailable: true });
      expect(logged).toHaveBeenCalledWith("session version lookup failed", expect.any(Error));

      jwtDecode.mockResolvedValueOnce(token);
      findUnique.mockResolvedValueOnce({ sessionVersion: 4 });
      const revoked = await runSessionCheck(() => decode({ token: "revoked" }));
      expect(revoked).toEqual({ result: null, storeUnavailable: false });

      jwtDecode.mockRejectedValueOnce(new Error("bad jwe"));
      await expect(
        runSessionCheck(() => decode({ token: "corrupted" }))
      ).rejects.toThrow("bad jwe");
    } finally {
      logged.mockRestore();
    }
  });

  it("jwt фиксирует sub, версию и время входа, игнорирует update и отклоняет токен без sub", async () => {
    const jwt = captured!.callbacks!.jwt! as unknown as (args: object) => Promise<object | null>;

    const token = await jwt({ token: {}, user: storedUser });
    expect(token).toEqual({
      sub: storedUser.id,
      sessionVersion: 3,
      signedInAt: expect.any(Number),
    });
    expect(findUnique).not.toHaveBeenCalled();

    await expect(
      jwt({ token, trigger: "update", session: { sessionVersion: 4, signedInAt: 999 } })
    ).resolves.toEqual(token);
    await expect(jwt({ token: {} })).resolves.toBeNull();
  });

  it("session отдаёт id, sessionVersion и signedInAt из токена с умолчаниями 0", async () => {
    const session = captured!.callbacks!.session! as unknown as (args: object) => Promise<{
      user: { id?: string };
      sessionVersion?: number;
      signedInAt?: number;
    }>;

    const full = await session({
      session: { user: {} },
      token: { sub: "user-1", sessionVersion: 3, signedInAt: 1700000000000 },
    });
    expect(full.user.id).toBe("user-1");
    expect(full.sessionVersion).toBe(3);
    expect(full.signedInAt).toBe(1700000000000);

    const legacy = await session({ session: { user: {} }, token: { sub: "user-1" } });
    expect(legacy.user.id).toBe("user-1");
    expect(legacy.sessionVersion).toBe(0);
    expect(legacy.signedInAt).toBe(0);
  });
});

describe("провайдер Google — только с обоими ключами (#124)", () => {
  const saved = { id: process.env.AUTH_GOOGLE_ID, secret: process.env.AUTH_GOOGLE_SECRET };
  const original = captured;

  afterEach(() => {
    process.env.AUTH_GOOGLE_ID = saved.id;
    process.env.AUTH_GOOGLE_SECRET = saved.secret;
    if (saved.id === undefined) delete process.env.AUTH_GOOGLE_ID;
    if (saved.secret === undefined) delete process.env.AUTH_GOOGLE_SECRET;
    captured = original;
  });

  /** Провайдеры конфигурации, собранной заново при заданных ключах. */
  async function providerIds(id: string | undefined, secret: string | undefined) {
    if (id === undefined) delete process.env.AUTH_GOOGLE_ID;
    else process.env.AUTH_GOOGLE_ID = id;
    if (secret === undefined) delete process.env.AUTH_GOOGLE_SECRET;
    else process.env.AUTH_GOOGLE_SECRET = secret;
    await jest.isolateModulesAsync(async () => {
      await import("./auth");
    });
    return captured!.providers.map((p) => (p as { id: string }).id);
  }

  it("без ключей — только вход по паролю: /api/auth/providers не перечислит google", async () => {
    expect(await providerIds(undefined, undefined)).toEqual(["credentials"]);
  });

  it("пустые ключи, как в прод-шаблоне, — тоже без Google", async () => {
    expect(await providerIds("", "")).toEqual(["credentials"]);
  });

  it("с обоими ключами — Google и пароль, как прежде", async () => {
    expect(await providerIds("id", "secret")).toEqual(["google", "credentials"]);
  });
});
