"use client";

import { useEffect } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";

/*
  Issue #128: граница ошибок сегментов — вместо английского фреймворкового
  экрана русская страница в оформлении сайта. Работает внутри layout: сбой
  одной страницы гасится здесь, шапка и навигация остаются живыми.

  retry() перепробовать отрисовать subtree; digest это идентификатор ошибки в
  серверном логе, показываем его: по нему ошибку можно найти, если повтор не
  помог.
*/
export default function ErrorBoundary({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-3xl font-bold">Что-то пошло не так</h1>
      <p className="text-muted">
        Страница не открылась. Попробуйте ещё раз — если не поможет,
        вернитесь на главную.
      </p>
      {error.digest && (
        <p className="font-mono text-xs text-muted">Код ошибки: {error.digest}</p>
      )}
      <div className="mt-2 flex flex-wrap justify-center gap-3">
        <Button onClick={() => retry()}>Попробовать снова</Button>
        <Link href="/" className="inline-block">
          <Button variant="secondary">На главную</Button>
        </Link>
      </div>
    </div>
  );
}
