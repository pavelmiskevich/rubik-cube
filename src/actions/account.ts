"use server";

import bcrypt from "bcryptjs";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  passwordFits,
} from "@/lib/credentialLimits";
import { loginFailed, loginSucceeded, loginTryReserve } from "@/lib/loginThrottle";
import { getClientIp } from "@/lib/rate-limit";

export type AccountActionResult = { success: true } | { error: string };

const RECENT_SIGN_IN_MS = 5 * 60 * 1000;
const EXPIRED = { error: "Сессия завершена. Войдите заново." };
const ACCOUNT_MISMATCH = { error: "Аккаунт в браузере изменился. Обновите страницу." };
const INVALID_PASSWORD = { error: "Неверный текущий пароль." };
const OPERATION_FAILED = { error: "Не удалось выполнить операцию. Попробуйте ещё раз." };
const PASSWORD_LENGTH_ERROR = {
  error: `Новый пароль должен содержать минимум ${PASSWORD_MIN_LENGTH} символов и быть не длиннее ${PASSWORD_MAX_BYTES} латинских букв или ${PASSWORD_MAX_BYTES / 2} русских.`,
};

type ActiveSession = { id: string; version: number; signedInAt: number };

type SessionCheck =
  | { ok: true; session: ActiveSession }
  | { ok: false; result: AccountActionResult };

async function requireSession(
  expectedUserId: FormDataEntryValue | string | null | undefined
): Promise<SessionCheck> {
  const session = await auth();
  const id = session?.user?.id;
  const version = session?.sessionVersion;
  if (!id || version === undefined) return { ok: false, result: EXPIRED };
  if (typeof expectedUserId !== "string" || expectedUserId !== id) {
    return { ok: false, result: ACCOUNT_MISMATCH };
  }
  return { ok: true, session: { id, version, signedInAt: session.signedInAt ?? 0 } };
}

async function verifyCurrentPassword(
  email: string,
  passwordHash: string,
  candidate: FormDataEntryValue | null
): Promise<AccountActionResult | null> {
  if (typeof candidate !== "string" || !candidate || !passwordFits(candidate)) {
    return INVALID_PASSWORD;
  }
  const ip = await getClientIp();
  const release = loginTryReserve(ip, email);
  if (!release) {
    return { error: "Слишком много попыток. Попробуйте позже." };
  }
  try {
    if (!(await bcrypt.compare(candidate, passwordHash))) {
      loginFailed(ip, email);
      return INVALID_PASSWORD;
    }
    loginSucceeded(ip, email);
    return null;
  } finally {
    release();
  }
}

export async function changePassword(form: FormData): Promise<AccountActionResult> {
  const check = await requireSession(form.get("accountId"));
  if (!check.ok) return check.result;
  const { session } = check;

  const next = form.get("newPassword");
  if (typeof next !== "string" || next.length < PASSWORD_MIN_LENGTH || !passwordFits(next)) {
    return PASSWORD_LENGTH_ERROR;
  }
  if (next === form.get("currentPassword")) {
    return { error: "Новый пароль должен отличаться от текущего." };
  }

  // Условие повторяется при записи, на случай отзыва сессии за время проверки.
  const where = { id: session.id, sessionVersion: session.version };
  try {
    const user = await prisma.user.findUnique({
      where,
      select: { password: true, email: true },
    });
    if (!user) return EXPIRED;
    if (user.password === null) {
      return { error: "У аккаунта нет пароля." };
    }

    const passwordError = await verifyCurrentPassword(
      user.email,
      user.password,
      form.get("currentPassword")
    );
    if (passwordError) return passwordError;

    const password = await bcrypt.hash(next, 12);
    const result = await prisma.user.updateMany({
      where,
      data: { password, sessionVersion: { increment: 1 } },
    });
    return result.count ? { success: true } : EXPIRED;
  } catch (error) {
    console.error("changePassword failed", error);
    return OPERATION_FAILED;
  }
}

export async function revokeAllSessions(accountId: string): Promise<AccountActionResult> {
  const check = await requireSession(accountId);
  if (!check.ok) return check.result;
  const { session } = check;

  try {
    const result = await prisma.user.updateMany({
      where: { id: session.id, sessionVersion: session.version },
      data: { sessionVersion: { increment: 1 } },
    });
    return result.count ? { success: true } : EXPIRED;
  } catch (error) {
    console.error("revokeAllSessions failed", error);
    return OPERATION_FAILED;
  }
}

export async function deleteAccount(form: FormData): Promise<AccountActionResult> {
  const check = await requireSession(form.get("accountId"));
  if (!check.ok) return check.result;
  const { session } = check;

  if (form.get("confirm") !== "УДАЛИТЬ") {
    return { error: "Введите УДАЛИТЬ для подтверждения." };
  }

  // Условие повторяется при записи, на случай отзыва сессии за время проверки.
  const where = { id: session.id, sessionVersion: session.version };
  try {
    const user = await prisma.user.findUnique({
      where,
      select: { password: true, email: true },
    });
    if (!user) return EXPIRED;

    if (user.password !== null) {
      const passwordError = await verifyCurrentPassword(
        user.email,
        user.password,
        form.get("deletePassword")
      );
      if (passwordError) return passwordError;
    } else if (!session.signedInAt || Date.now() - session.signedInAt > RECENT_SIGN_IN_MS) {
      return { error: "Выйдите и войдите заново. После входа на удаление есть пять минут." };
    }

    const result = await prisma.user.deleteMany({ where });
    return result.count ? { success: true } : EXPIRED;
  } catch (error) {
    console.error("deleteAccount failed", error);
    return OPERATION_FAILED;
  }
}
