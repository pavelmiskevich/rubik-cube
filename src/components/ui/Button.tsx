import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

/* Один акцент на весь интерфейс: состояния кодирует только success/danger. */
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-white hover:opacity-90",
  secondary: "border bg-surface-2 text-text hover:bg-surface",
  ghost: "text-muted hover:text-text",
  danger: "bg-danger text-white hover:opacity-90",
};

/*
  Общая база вида кнопки: <button> использует её как есть, BUTTON_LINK_CLASSES
  ниже строит на ней вид ссылки. Вынесена из className без изменений.
*/
const BASE_CLASSES =
  "inline-flex items-center justify-center rounded-control px-4 py-2 text-sm font-semibold transition-opacity";
const DISABLED_CLASSES =
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted disabled:hover:opacity-100";

/**
 * Ссылка под главную кнопку: стилизовать <a> этими классами, а не вкладывать
 * <Button> внутрь <a> — вложенный <button> ломает HTML и WCAG 4.1.2: двойной
 * таб-стоп и непонятная роль для скринридера (#185).
 */
export const BUTTON_LINK_CLASSES = `${BASE_CLASSES} ${VARIANTS.primary}`;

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
      className={`${BASE_CLASSES} ${DISABLED_CLASSES} ${VARIANTS[variant]} ${className}`}
      {...rest}
    />
  );
}
