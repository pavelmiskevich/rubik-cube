import { NO_INDEX_PATHS } from "@/lib/site";
import robots from "./robots";

/*
  Issue #128: поисковик не должен залезать во внутренние страницы, но остальное
  открыто, а карта сайта объявлена на боевом адресе.
*/
describe("robots (прода-robots.txt)", () => {
  it("открывает всё, кроме служебных страниц", () => {
    const route = robots();
    const rule = Array.isArray(route.rules) ? route.rules[0] : route.rules;
    const disallow = Array.isArray(rule.disallow)
      ? rule.disallow
      : rule.disallow === undefined
        ? []
        : [rule.disallow];

    expect(rule.userAgent).toBe("*");
    expect(rule.allow).toBe("/");
    for (const path of NO_INDEX_PATHS) {
      expect(disallow).toContain(path);
    }
  });

  it("ссылается на карту сайта боевого адреса", () => {
    // Адрес зашит литералом: ссылка на домен-заполнитель в прода-robots.txt
    // — ровно тот дефект (#128), который проверяется; сверка с SITE_URL
    // была бы тавтолией.
    const route = robots();
    expect(route.sitemap).toBe("https://rubik-cube.miskevich.ru/sitemap.xml");
  });
});
