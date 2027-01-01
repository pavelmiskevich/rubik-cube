"use server";

import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import {
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  passwordFits,
} from "@/lib/credentialLimits";

const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Имя должно содержать минимум 2 символа")
    .max(NAME_MAX_LENGTH, `Имя должно быть не длиннее ${NAME_MAX_LENGTH} символов`),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(EMAIL_MAX_LENGTH, "Слишком длинный email")
    .email("Неверный формат email"),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Пароль должен содержать минимум ${PASSWORD_MIN_LENGTH} символов`)
    .refine(
      passwordFits,
      `Пароль слишком длинный: не больше ${PASSWORD_MAX_BYTES} латинских букв или ${PASSWORD_MAX_BYTES / 2} русских`
    ),
});

const WINDOW_MS = 15 * 60 * 1000;
const REGISTER_LIMIT = 5;

const TOO_MANY_ATTEMPTS = "Слишком много попыток. Попробуйте позже.";

export async function registerUser(formData: FormData) {
  try {
    const ip = await getClientIp();
    if (!rateLimit(`register:${ip}`, { limit: REGISTER_LIMIT, windowMs: WINDOW_MS }).allowed) {
      return { error: TOO_MANY_ATTEMPTS };
    }

    const parsed = registerSchema.safeParse({
      name: formData.get("name"),
      email: formData.get("email"),
      password: formData.get("password"),
    });

    if (!parsed.success) {
      return { error: parsed.error.issues[0].message };
    }

    const { name, email, password } = parsed.data;
    const hashedPassword = await bcrypt.hash(password, 12);

    try {
      await prisma.user.create({
        data: { name, email, password: hashedPassword },
      });
    } catch (error) {
      // P2002 = unique constraint on email. Reporting "already registered"
      // would turn the form into an account-enumeration oracle, so a taken
      // email gets exactly the same answer as a fresh one.
      if (isPrismaError(error, "P2002")) {
        return { success: true };
      }
      throw error;
    }

    return { success: true };
  } catch (error) {
    console.error("registerUser failed", error);
    return { error: "Произошла ошибка при регистрации" };
  }
}

// Лимит входа — в authorize (src/lib/loginThrottle.ts): форма лишь одна из
// дорог к проверке пароля, адрес входа библиотеки принимает запросы и напрямую.
// С #213 вход делает сама форма клиентским signIn: серверное действие с
// мягким переходом не сообщало SessionProvider, и шапка до перезагрузки
// оставалась «не вошёл». Серверного действия входа больше нет.

function isPrismaError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === code
  );
}
