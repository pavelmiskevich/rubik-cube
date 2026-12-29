"use client";

import { useRef, useState } from "react";
import { loginUser } from "@/actions/auth";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import SubmitButton from "@/components/ui/SubmitButton";
import { EMAIL_MAX_LENGTH } from "@/lib/credentialLimits";

/**
 * Действие входа отвечает не всегда: соединение может быть сброшено, сайт —
 * кратковременно недоступен. Без catch исключение из действия уходит в React,
 * кнопка навсегда остаётся «Загрузка...», а без границы ошибок роняется и вся
 * страница (#137).
 */
const NETWORK_ERROR = "Не получилось связаться с сайтом, попробуйте ещё раз";

/**
 * Успешный signIn завершается служебной ошибкой NEXT_REDIRECT: на странице её
 * ловит роутер и уходит по адресу. Это не сбой, и форма её глотать не вправе —
 * иначе пользователь останется на входе.
 */
function isRedirectError(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;");
}

/** `google` — подключён ли провайдер Google; решает сервер (#124). */
export default function LoginForm({ google }: { google: boolean }) {
  const [error, setError] = useState<string | null>(null);
  /*
    #203: ровно одна отправка, пока ответ не получен. Кнопка с useFormStatus
    гаснет с первого щелчка, но Enter внутри формы и щелчок до перерисовки
    доходят до действия и здесь: пока ответ в пути, повтор игнорируется.
  */
  const inFlightRef = useRef(false);
  /*
    #204: по завершении действия формы React по штату зовёт form.reset() и
    стирает неуправляемые поля — почту приходилось набирать заново. Почту держим
    в состоянии (управляемое поле переживает сброс), пароль намеренно нет: с
    неудачной попыткой он очищается, и просим ввести его заново.
  */
  const [email, setEmail] = useState("");
  const searchParams = useSearchParams();
  const registered = searchParams.get("registered");
  const loginError = searchParams.get("error");

  async function handleSubmit(formData: FormData) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    try {
      const res = await loginUser(formData);
      if (res?.error) {
        setError(res.error);
      }
    } catch (caught) {
      if (isRedirectError(caught)) throw caught;
      setError(NETWORK_ERROR);
    } finally {
      inFlightRef.current = false;
    }
  }

  return (
    <Card className="space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-bold">Вход в аккаунт</h1>
        {loginError && !error && (
          <p role="alert" className="text-sm text-danger">
            {loginError === "OAuthAccountNotLinked"
              ? "Внешний вход не связан с этим аккаунтом. Используйте прежний способ входа."
              : "Не удалось войти. Попробуйте ещё раз."}
          </p>
        )}
        {registered && (
          <p className="text-sm text-success">
            Регистрация успешна — теперь можно войти.
          </p>
        )}
      </div>

      <form action={handleSubmit} className="space-y-4">
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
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
          autoComplete="current-password"
          required
        />
        {error && (
          <p className="text-xs text-muted">
            Пароль после неудачной попытки введите заново.
          </p>
        )}
        <SubmitButton label="Войти" className="w-full" />
      </form>

      {google && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-border" />
            Или
            <span className="h-px flex-1 bg-border" />
          </div>

          <Button
            variant="secondary"
            className="w-full"
            onClick={() => signIn("google", { redirectTo: "/profile" })}
          >
            Войти через Google
          </Button>
        </>
      )}

      <p className="text-center text-sm text-muted">
        Нет аккаунта?{" "}
        <Link
          href="/register"
          className="font-semibold text-accent-text hover:underline"
        >
          Зарегистрироваться
        </Link>
      </p>
    </Card>
  );
}
