"use client";

import { useRef, useState } from "react";
import { signOut } from "next-auth/react";
import { manageAccount } from "@/actions/account";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { PASSWORD_MIN_LENGTH } from "@/lib/credentialLimits";

export default function AccountControls({ hasPassword }: { hasPassword: boolean }) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(form: FormData) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await manageAccount(form);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      await signOut({ redirectTo: form.get("operation") === "delete" ? "/" : "/login" });
    } catch {
      setError("Не удалось подтвердить результат. Обновите страницу и проверьте вход.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <section className="space-y-5 border-t pt-6" aria-labelledby="security">
      <h2 id="security" className="text-lg font-semibold">Безопасность аккаунта</h2>
      {hasPassword && (
        <details>
          <summary className="cursor-pointer py-2 font-medium">Сменить пароль</summary>
          <form action={submit} className="mt-3 space-y-4">
            <input type="hidden" name="operation" value="password" />
            <Field type="password" name="currentPassword" label="Текущий пароль" autoComplete="current-password" required />
            <Field type="password" name="newPassword" label="Новый пароль" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} required />
            <p className="text-sm text-muted">
              Минимум 8 символов, максимум 72 байта. После смены пароля войдите заново на всех устройствах.
            </p>
            <Button disabled={pending} type="submit">Сохранить пароль</Button>
          </form>
        </details>
      )}
      <form action={submit} className="space-y-3">
        <input type="hidden" name="operation" value="revoke" />
        <p className="text-sm text-muted">Сеансы завершатся и на этом устройстве.</p>
        <Button type="submit" variant="secondary" disabled={pending}>Завершить все сеансы</Button>
      </form>
      <details className="border-t pt-4">
        <summary className="cursor-pointer py-2 font-medium text-danger">Удалить аккаунт</summary>
        <form action={submit} className="mt-3 space-y-4">
          <input type="hidden" name="operation" value="delete" />
          <p className="text-sm">Аккаунт, все сборки и прогресс уроков удалятся безвозвратно.</p>
          {hasPassword ? (
            <Field type="password" name="deletePassword" label="Пароль для удаления" autoComplete="current-password" required />
          ) : (
            <p className="text-sm">Для удаления нужно войти в аккаунт в последние пять минут.</p>
          )}
          <Field name="confirm" label="Введите УДАЛИТЬ" autoComplete="off" required />
          <Button type="submit" disabled={pending} variant="danger">Удалить навсегда</Button>
        </form>
      </details>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
