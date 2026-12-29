"use server";

import bcrypt from "bcryptjs";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { PASSWORD_MIN_LENGTH, passwordFits } from "@/lib/credentialLimits";
import { loginFailed, loginSucceeded, loginTryReserve } from "@/lib/loginThrottle";
import { getClientIp } from "@/lib/rate-limit";

const expired = { error: "Сессия завершена. Войдите заново." };
const invalid = { error: "Неверный текущий пароль." };

export async function manageAccount(form: FormData) {
  const session = await auth();
  const id = session?.user?.id;
  const version = session?.sessionVersion;
  if (!id || version === undefined) return expired;

  // Условие повторяется при записи, на случай отзыва сессии за время проверки.
  const where = { id, sessionVersion: version };
  const operation = form.get("operation");
  if (operation === "revoke") {
    const result = await prisma.user.updateMany({
      where, data: { sessionVersion: { increment: 1 } },
    });
    return result.count ? { success: true } : expired;
  }

  if (operation !== "password" && operation !== "delete") return expired;
  if (operation === "delete" && form.get("confirm") !== "УДАЛИТЬ") {
    return { error: "Введите УДАЛИТЬ для подтверждения." };
  }
  const next = form.get("newPassword");
  if (operation === "password") {
    if (typeof next !== "string" || next.length < PASSWORD_MIN_LENGTH || !passwordFits(next)) {
      return { error: "Новый пароль должен содержать от 8 символов и занимать не более 72 байт." };
    }
    if (next === form.get("currentPassword")) {
      return { error: "Новый пароль должен отличаться от текущего." };
    }
  }

  const user = await prisma.user.findUnique({ where, select: { password: true, email: true } });
  if (!user) return expired;
  if (user.password !== null) {
    const current = form.get(operation === "delete" ? "deletePassword" : "currentPassword");
    if (typeof current !== "string" || !current || !passwordFits(current)) return invalid;
    const ip = await getClientIp();
    const release = loginTryReserve(ip, user.email);
    if (!release) return { error: "Слишком много попыток. Попробуйте позже." };
    try {
      if (!(await bcrypt.compare(current, user.password))) {
        loginFailed(ip, user.email);
        return invalid;
      }
      loginSucceeded(ip, user.email);
    } finally {
      release();
    }
  } else {
    if (operation !== "delete") return { error: "У аккаунта нет пароля." };
    if (!session.signedInAt || Date.now() - session.signedInAt > 300_000) {
      return { error: "Выйдите и войдите заново. После входа на удаление есть пять минут." };
    }
  }

  if (operation === "delete") {
    const result = await prisma.user.deleteMany({ where });
    return result.count ? { success: true } : expired;
  }
  const password = await bcrypt.hash(next as string, 12);
  const result = await prisma.user.updateMany({
    where, data: { password, sessionVersion: { increment: 1 } },
  });
  return result.count ? { success: true } : expired;
}
