import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { googleConfigured } from "@/lib/googleAuth";
import { metaNoindex } from "@/lib/site";
import LoginForm from "./LoginForm";

/* Личные разделы от индексации закрыты и здесь, и в robots.txt (#128). */
export const metadata: Metadata = {
  title: "Вход",
  ...metaNoindex(),
};

export default async function LoginPage() {
  // Ключи Google читаются при запросе, а не при сборке: образ собирается в CI
  // без них, и предварительный рендер навсегда запомнил бы «кнопки нет» (#124).
  await connection();
  const google = googleConfigured();

  return (
    <div className="mx-auto w-full max-w-md">
      <Suspense fallback={<p className="text-muted">Загрузка...</p>}>
        <LoginForm google={google} />
      </Suspense>
    </div>
  );
}
