"use client";

import { useFormStatus } from "react-dom";
import Button, { type ButtonProps } from "./Button";

/*
  Кнопка отправки формы с действием. Загрузку читает через useFormStatus (#203):
  setLoading внутри действия формы — часть перехода, и пока действие ждёт
  ответ, кнопка его не видит и остаётся доступной — второй щелчок или Enter
  шлют повторную отправку. Компонент уровнем ниже <form> знает об отправке
  с самого первого щелчка и гасит кнопку сразу.
*/
export default function SubmitButton({
  label,
  pendingLabel = "Загрузка...",
  ...rest
}: Omit<ButtonProps, "type" | "children"> & { label: string; pendingLabel?: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending} {...rest}>
      {pending ? pendingLabel : label}
    </Button>
  );
}
