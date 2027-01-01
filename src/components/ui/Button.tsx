import type { ButtonHTMLAttributes, ComponentProps } from "react";
import Link from "next/link";

type Variant = "primary" | "secondary" | "ghost" | "danger";

/* Один акцент на весь интерфейс: состояния кодирует только success/danger. */
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-white hover:opacity-90",
  secondary: "border bg-surface-2 text-text hover:bg-surface",
  ghost: "text-muted hover:text-text",
  danger: "bg-danger text-white hover:opacity-90",
};

/*
  Кнопочный стиль живёт здесь, одной строкой, чтобы его могла надеть и ссылка.
  Кнопку внутри ссылки носить нельзя: вложенный control даёт двойной таб-стоп
  и двойную роль у скринридера (#129, WCAG 4.1.2 nested-interactive). Где
  кнопка ведёт на страницу — LinkButton: тот же вид, но один элемент в дереве.
  disabled-состояния достаются только <button>: ссылке они не грозиют.
*/
export function buttonClassName(variant: Variant = "primary", className = ""): string {
  return `inline-flex items-center justify-center rounded-control px-4 py-2 text-sm font-semibold transition-opacity disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted disabled:hover:opacity-100 ${VARIANTS[variant]} ${className}`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

export default function Button({
  variant = "primary",
  className = "",
  ...rest
}: ButtonProps) {
  return (
    <button
      /*
        Отключённая кнопка гасится в нейтральный, а не в акцент под прозрачностью:
        приглушённый акцент продолжает читаться как «главное действие», что для
        непрожимаемой кнопки ровно неверный сигнал. Вариант disabled: перебивает
        заливку варианта по специфичности (класс + псевдокласс).
      */
      className={buttonClassName(variant, className)}
      {...rest}
    />
  );
}

export type LinkButtonProps = ComponentProps<typeof Link> & { variant?: Variant };

/*
  Ссылка в обличье кнопки (#129): next/link с классами Button. Переход —
  навигация, у неё должен быть один таб-стоп и одна роль — ссылка; вид при
  этом не отличается от Button того же варианта.
*/
export function LinkButton({ variant = "primary", ...props }: LinkButtonProps) {
  const { className = "", ...rest } = props;
  return <Link {...rest} className={buttonClassName(variant, className)} />;
}
