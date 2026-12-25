import type { Metadata } from "next";
import { metaNoindex } from "@/lib/site";

/*
  Сама страница регистрации — клиентский компонент, а metadata клиентские
  файлы не экспортируют. Layout — серверная обёртка сегмента: заголовок и
  noindex живут здесь (#128).
*/
export const metadata: Metadata = {
  title: "Регистрация",
  ...metaNoindex(),
};

export default function RegisterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
