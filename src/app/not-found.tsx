import type { Metadata } from "next";
import Link from "next/link";
import Button from "@/components/ui/Button";

/*
  Issue #128: фреймворковая 404 была на английском и без оформления сайта.
  Корневой not-found ловит и не найденные маршруты, и notFound() из страниц
  (например, несуществующий slug урока). Заголовок через metadata: на 404
  Next по-прежнему сам добавит meta robots noindex, но заголовок теперь наш.
*/
export const metadata: Metadata = {
  title: "Страница не найдена",
};

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 py-16 text-center">
      <p className="text-7xl font-bold text-muted" aria-hidden>
        404
      </p>
      <h1 className="text-3xl font-bold">Страница не найдена</h1>
      <p className="text-muted">
        Такой страницы нет: возможно, адрес устарел или в нём опечатка.
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-3">
        <Link href="/" className="inline-block">
          <Button>На главную</Button>
        </Link>
        <Link href="/learn" className="inline-block">
          <Button variant="secondary">Курс</Button>
        </Link>
      </div>
    </div>
  );
}
