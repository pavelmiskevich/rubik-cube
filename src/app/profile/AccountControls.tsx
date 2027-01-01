"use client";

import { useRef, useState } from "react";
import { signOut } from "next-auth/react";
import {
  changePassword,
  deleteAccount,
  revokeAllSessions,
  type AccountActionResult,
} from "@/actions/account";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH } from "@/lib/credentialLimits";

type Section = "password" | "revoke" | "delete";

export default function AccountControls({
  accountId,
  hasPassword,
}: {
  accountId: string;
  hasPassword: boolean;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ section: Section; message: string } | null>(null);

  async function run(
    section: Section,
    action: () => Promise<AccountActionResult>,
    redirectTo: string
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if ("error" in result) {
        setError({ section, message: result.error });
        return;
      }
      await signOut({ redirectTo });
    } catch {
      setError({
        section,
        message: "Не удалось подтвердить результат. Обновите страницу и проверьте вход.",
      });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const errorFor = (section: Section) =>
    error?.section === section ? (
      <p role="alert" className="text-sm text-danger">
        {error.message}
      </p>
    ) : null;

  return (
    <section className="space-y-5 border-t pt-6" aria-labelledby="security">
      <h2 id="security" className="text-lg font-semibold">Безопасность аккаунта</h2>
      {hasPassword && (
        <details>
          <summary className="cursor-pointer py-2 font-medium">Сменить пароль</summary>
          <form
            action={(form) => run("password", () => changePassword(form), "/login")}
            className="mt-3 space-y-4"
          >
            <input type="hidden" name="accountId" value={accountId} />
            <Field
              type="password"
              name="currentPassword"
              label="Текущий пароль"
              autoComplete="current-password"
              required
            />
            <Field
              type="password"
              name="newPassword"
              label="Новый пароль"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              required
            />
            <p className="text-sm text-muted">
              Минимум {PASSWORD_MIN_LENGTH} символов, не больше {PASSWORD_MAX_BYTES} латинских букв или {PASSWORD_MAX_BYTES / 2} русских. После смены пароля войдите заново на всех устройствах.
            </p>
            {errorFor("password")}
            <Button disabled={pending} type="submit">Сохранить пароль</Button>
          </form>
        </details>
      )}
      <form
        action={() => run("revoke", () => revokeAllSessions(accountId), "/login")}
        className="space-y-3"
      >
        <p className="text-sm text-muted">Сеансы завершатся и на этом устройстве.</p>
        {errorFor("revoke")}
        <Button type="submit" variant="secondary" disabled={pending}>
          Завершить все сеансы
        </Button>
      </form>
      <details className="border-t pt-4">
        <summary className="cursor-pointer py-2 font-medium text-danger">Удалить аккаунт</summary>
        <form
          action={(form) => run("delete", () => deleteAccount(form), "/")}
          className="mt-3 space-y-4"
        >
          <input type="hidden" name="accountId" value={accountId} />
          <p className="text-sm">Аккаунт, все сборки и прогресс уроков удалятся безвозвратно.</p>
          {hasPassword ? (
            <Field
              type="password"
              name="deletePassword"
              label="Пароль для удаления"
              autoComplete="current-password"
              required
            />
          ) : (
            <p className="text-sm">Для удаления нужно войти в аккаунт в последние пять минут.</p>
          )}
          <Field name="confirm" label="Введите УДАЛИТЬ" autoComplete="off" required />
          {errorFor("delete")}
          <Button type="submit" disabled={pending} variant="danger">
            Удалить навсегда
          </Button>
        </form>
      </details>
    </section>
  );
}
