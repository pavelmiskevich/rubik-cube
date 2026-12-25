"use client";

import { useRef, useState } from "react";
import { registerUser } from "@/actions/auth";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import SubmitButton from "@/components/ui/SubmitButton";
import {
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
} from "@/lib/credentialLimits";

/*
  Действие регистрации может не ответить: соединение сброшено, сайт
  кратковременно недоступен. Без catch исключение из действия уходит в React,
  кнопка навсегда остаётся «Загрузка...», а без границы ошибок роняется и вся
  страница (#137). В отличие от входа, registerUser сам не бросает и не
  перенаправляет, поэтому здесь перенаправление перехватывать не нужно.
*/
const NETWORK_ERROR = "Не получилось связаться с сайтом, попробуйте ещё раз";

export default function RegisterPage() {
  const [error, setError] = useState<string | null>(null);
  /*
    #203: ровно одна отправка, пока ответ не получен. Кнопка с useFormStatus
    гаснет с первого щелчка, но Enter внутри формы и щелчок до перерисовки
    доходят до действия и здесь: пока ответ в пути, повтор игнорируется.
  */
  const inFlightRef = useRef(false);
  /*
    #204: по завершении действия формы React зовёт form.reset() и стирает
    неуправляемые поля — имя и почту приходилось набирать заново. Держим их в
    состоянии (управляемые поля переживают сброс), пароль намеренно нет: с
    неудачной попыткой он очищается, и просим ввести его заново.
  */
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const router = useRouter();

  async function handleSubmit(formData: FormData) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    try {
      const res = await registerUser(formData);
      if (res?.error) {
        setError(res.error);
      } else {
        router.push("/login?registered=true");
      }
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      inFlightRef.current = false;
    }
  }

  return (
    <div className="mx-auto w-full max-w-md">
      <Card className="space-y-6">
        <h1 className="text-center text-2xl font-bold">Регистрация</h1>

        <form action={handleSubmit} className="space-y-4">
          {error && (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          {/* Длины — подсказка браузеру, а проверка — на сервере (#117). */}
          <Field
            label="Имя"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={NAME_MAX_LENGTH}
            required
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Field
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={EMAIL_MAX_LENGTH}
            required
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
          />
          <Field
            label="Пароль"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_BYTES}
            required
          />
          {error && (
            <p className="text-xs text-muted">
              Пароль после неудачной попытки введите заново.
            </p>
          )}
          <SubmitButton label="Зарегистрироваться" className="w-full" />
        </form>

        <p className="text-center text-sm text-muted">
          Есть аккаунт?{" "}
          <Link
            href="/login"
            className="font-semibold text-accent-text hover:underline"
          >
            Войти
          </Link>
        </p>
      </Card>
    </div>
  );
}
