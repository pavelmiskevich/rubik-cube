import { LESSONS } from "@/content/lessons";
import { NO_INDEX_PATHS, SITE_URL } from "@/lib/site";
import sitemap from "./sitemap";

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
      SITE_URL,
      `${SITE_URL}/learn`,
      ...LESSONS.map((lesson) => `${SITE_URL}/learn/${lesson.slug}`),
      `${SITE_URL}/solve`,
      `${SITE_URL}/timer`,
      `${SITE_URL}/trainer`,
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
      expect(url.startsWith(`${SITE_URL}/`) || url === SITE_URL).toBe(true);
    }
  });
});
