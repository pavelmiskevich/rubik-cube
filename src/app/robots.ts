import type { MetadataRoute } from "next";
import { NO_INDEX_PATHS, SITE_URL } from "@/lib/site";

/*
  Issue #128: Next отдаёт из этого файла /robots.txt. Публичные страницы
  открыты, внутренние (личный кабинет, вход, развёртка стилей) закрыты;
  список закрытых один на весь сайт — в src/lib/site.ts, оттуда же берёт его
  и noindex самих страниц.
*/
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...NO_INDEX_PATHS],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
