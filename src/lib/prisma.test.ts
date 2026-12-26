/**
 * Пул базы и экземпляр клиента (#215): у пула должны быть конечные таймауты
 * (ожидание соединения, таймауты запроса), иначе зависшая база копит очередь
 * ожидающих в pg-pool; экземпляр кэшируется на globalThis и в production —
 * Next собирает маршруты и серверные действия в разные слои со своими
 * копиями модулей (то же рассуждение, что у лимитов в #101).
 */

type PoolInstance = { options: Record<string, unknown> };

const poolInstances = (): PoolInstance[] => {
  const g = globalThis as unknown as { __pgPools?: PoolInstance[] };
  return (g.__pgPools ??= []);
};

// Склад на globalThis: isolateModules перечитывает фабрику мока, счётчик
// переживает перечитывание — так видно, сколько пулов построилось на деле.
jest.mock("pg", () => {
  const g = globalThis as unknown as { __pgPools?: PoolInstance[] };
  g.__pgPools ??= [];
  class Pool {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
      g.__pgPools!.push(this);
    }
  }
  return { Pool };
});

jest.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor(public pool: unknown) {}
  },
}));

jest.mock("../generated/prisma", () => ({
  PrismaClient: class {
    constructor(public config: unknown) {}
  },
}));

function loadPrisma(): unknown {
  let mod: { prisma: unknown } | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules грузит модуль синхронно
    mod = require("./prisma");
  });
  return mod!.prisma;
}

afterEach(() => {
  delete (globalThis as unknown as { prisma?: unknown }).prisma;
  poolInstances().length = 0;
  process.env.NODE_ENV = "test";
});

describe("prisma: один пул на процесс (#215)", () => {
  it("production: модульные слои сборки получают один и тот же экземпляр", () => {
    process.env.NODE_ENV = "production";

    const first = loadPrisma();
    const second = loadPrisma();

    expect(first).toBe(second);
    expect(poolInstances()).toHaveLength(1);
    expect(globalThis).toHaveProperty("prisma");
  });

  it("пул с конечным ожиданием соединения, таймаутами запроса и лимитом", () => {
    process.env.NODE_ENV = "production";

    loadPrisma();

    const [pool] = poolInstances();
    expect(pool).toBeDefined();
    const { connectionTimeoutMillis, query_timeout, statement_timeout, max } =
      pool!.options;
    expect(typeof connectionTimeoutMillis).toBe("number");
    expect(connectionTimeoutMillis).toBeGreaterThan(0);
    // Health-чеку достаточно 2 с, больше — очереди за health не держаться.
    expect(connectionTimeoutMillis).toBeLessThanOrEqual(3000);
    expect(query_timeout).toBeGreaterThan(0);
    expect(statement_timeout).toBeGreaterThan(0);
    expect(max).toBeGreaterThan(0);
  });
});
