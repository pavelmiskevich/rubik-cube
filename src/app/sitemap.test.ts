import { LESSONS } from "@/content/lessons";
import { NO_INDEX_PATHS } from "@/lib/site";
import sitemap from "./sitemap";

/*
  Боевой адрес зашит литералом, а не берётся из SITE_URL: домен-заполнитель
  в прода-sitemap.xml — ровно тот дефект (#128), который проверяется, а
  сравнение с SITE_URL было бы тавтолией.
*/
const PROD_URL = "https://rubik-cube.miskevich.ru";

/*
  Issue #128: в карте — публичные страницы (главная, курс, каждый урок,
  решатель, таймер, тренажёр); закрытые страницы и персональная статистика —
  нет. Состав проверяется множеством, а не «содержит»: лишняя запись тоже
  дефект.
*/
describe("sitemap (прода-sitemap.xml)", () => {
  const urls = () => sitemap().map((entry) => entry.url);

  it("перечисляет ровно публичные страницы", () => {
    const expected = new Set([
      PROD_URL,
      `${PROD_URL}/learn`,
      ...LESSONS.map((lesson) => `${PROD_URL}/learn/${lesson.slug}`),
      `${PROD_URL}/solve`,
      `${PROD_URL}/timer`,
      `${PROD_URL}/trainer`,
    ]);
    expect(new Set(urls())).toEqual(expected);
  });

  it("не включает закрытые от индекса страницы и статистику", () => {
    for (const path of [...NO_INDEX_PATHS, "/stats"]) {
      expect(urls().some((url) => new URL(url).pathname === path)).toBe(false);
    }
  });

  it("каждый адрес — абсолютный, на боевом домене", () => {
    for (const url of urls()) {
      expect(url.startsWith(`${PROD_URL}/`) || url === PROD_URL).toBe(true);
    }
  });
});
