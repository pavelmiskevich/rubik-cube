/**
 * Адрес сайта (#128). SITE_URL вычисляется при загрузке модуля, поэтому каждый
 * случай получает свежую копию модуля с нужным значением NEXT_PUBLIC_SITE_URL.
 * Пустое или состоящее из пробелов значение не должно доходить до
 * new URL(SITE_URL) в layout.tsx — иначе предрендер robots/sitemap падает на
 * сборке; таким значениям соответствует боевой домен по умолчанию.
 */

const PROD_URL = "https://rubik-cube.miskevich.ru";

const originalEnv = process.env.NEXT_PUBLIC_SITE_URL;

async function siteUrlWith(env?: string): Promise<string> {
  jest.resetModules();
  if (env === undefined) {
    delete process.env.NEXT_PUBLIC_SITE_URL;
  } else {
    process.env.NEXT_PUBLIC_SITE_URL = env;
  }
  return (await import("./site")).SITE_URL;
}

afterAll(() => {
  if (originalEnv === undefined) {
    delete process.env.NEXT_PUBLIC_SITE_URL;
  } else {
    process.env.NEXT_PUBLIC_SITE_URL = originalEnv;
  }
});

describe("SITE_URL", () => {
  it("без NEXT_PUBLIC_SITE_URL даёт боевой домен, а не заглушку", async () => {
    expect(await siteUrlWith(undefined)).toBe(PROD_URL);
  });

  it("пустая NEXT_PUBLIC_SITE_URL откатывается на боевой домен и не ломает new URL", async () => {
    const url = await siteUrlWith("");
    expect(url).toBe(PROD_URL);
    // new URL("") в layout.tsx уронил бы сборку — адрес обязан парситься.
    expect(() => new URL(url)).not.toThrow();
    expect(new URL(url).origin).toBe(PROD_URL);
  });

  it("значение из одних пробелов тоже откатывается на боевой домен", async () => {
    expect(await siteUrlWith("   ")).toBe(PROD_URL);
  });

  it("явный адрес переопределяет дефолт", async () => {
    expect(await siteUrlWith("https://staging.example.test")).toBe(
      "https://staging.example.test",
    );
  });

  it("пробелы по краям отрезаются, хвостовой слэш снимается", async () => {
    expect(await siteUrlWith("  https://staging.example.test/  ")).toBe(
      "https://staging.example.test",
    );
  });
});
