import type { Metadata } from "next";

/*
  Issue #128: идентификация сайта в одном месте — название, адрес, описание.
  Отсюда же растут метаданные layout, robots.txt и sitemap.xml.

  SITE_URL — базовый адрес для абсолютных ссылок, которые требуют поисковики
  (metadataBase, Sitemap, Open Graph). Значением по умолчанию стоит боевой
  домен https://rubik-cube.miskevich.ru (STATE.md, deploy.yml): robots.txt,
  sitemap.xml и metadataBase предрендерятся на next build, и без переменной
  сборки в прод должен уезжать рабочий адрес, а не заглушка. На сборке адрес
  переопределяется NEXT_PUBLIC_SITE_URL (в Dockerfile — ARG builder-стадии);
  пустое или состоящее из пробелов значение откатывается на дефолт, чтобы
  new URL(SITE_URL) в layout не ронял сборку. Хвостовой слэш отрезается:
  сборщики `${SITE_URL}/...` рассчитывают на адрес без него.
*/
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://rubik-cube.miskevich.ru"
).replace(/\/+$/, "");

/*
  Название во всех мета-заголовках одно — раньше layout нёс английское
  «Rubik's Cube Platform», а страницы и шапка — «RubikPlatform» (#128).
*/
export const SITE_NAME = "RubikPlatform";
export const SITE_TITLE = `${SITE_NAME} — кубик Рубика для начинающих`;
export const SITE_DESCRIPTION =
  "Пошаговый курс сборки кубика Рубика 3×3, таймер со скрэмблами по правилам WCA, 3D-тренажёр и решатель раскраски — бесплатно и без регистрации.";

/*
  Внутренние страницы: личный кабинет, вход/регистрация и развёртка стилей.
  robots.txt не пускает туда краулер, meta robots noindex — страховка на случай
  прямой ссылки извне, которая приведёт страницу в индекс вопреки robots.
*/
export const NO_INDEX_PATHS = [
  "/styleguide",
  "/profile",
  "/login",
  "/register",
] as const;

/* Заготовка для metadata страниц из NO_INDEX_PATHS. */
export function metaNoindex(): Metadata {
  return { robots: { index: false } };
}
