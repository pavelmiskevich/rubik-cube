import type { MetadataRoute } from "next";
import { LESSONS } from "@/content/lessons";
import { SITE_URL } from "@/lib/site";

/*
  Issue #128: Next отдаёт из этого файла /sitemap.xml. Состав ровно публичные
  страницы: главная, курс, каждый урок и три инструмента. Закрытые от индекса
  пути и персональная статистика здесь не нужны — краулеру нечего делать ни
  в чужом профиле, ни на служебных развёртках.

  lastmod намеренно нет: честной даты изменения у страниц нет, а выдуманная
  или date.now() при каждой сборке обесценивает карту и мешает prerender.
*/
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE_URL, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/learn`, changeFrequency: "weekly", priority: 0.9 },
    ...LESSONS.map((lesson) => ({
      url: `${SITE_URL}/learn/${lesson.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    { url: `${SITE_URL}/solve`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/timer`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/trainer`, changeFrequency: "monthly", priority: 0.7 },
  ];
}
