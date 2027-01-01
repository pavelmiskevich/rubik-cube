import NextAuth, { CredentialsSignin } from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "./lib/prisma";
import bcrypt from "bcryptjs";
import { decode as defaultJwtDecode } from "next-auth/jwt";
import { markSessionStoreUnavailable } from "./lib/sessionRefresh";
import { getClientIp } from "./lib/rate-limit";
import { EMAIL_MAX_LENGTH, passwordFits } from "./lib/credentialLimits";
import { googleConfigured } from "./lib/googleAuth";
import {
  LOGIN_RATE_LIMITED,
  loginFailed,
  loginSucceeded,
  loginTryReserve,
} from "./lib/loginThrottle";

// Dummy hash for constant-time comparison when user is not found (cost=12)
const DUMMY_HASH = "$2b$12$aY4dNGXWaW7uw3o95lhgXO2qUtU.11Z60yJjotDdFqiHDjCKMth9y";

declare module "next-auth" {
  interface User {
    sessionVersion?: number;
  }

  interface Session {
    sessionVersion?: number;
    signedInAt?: number;
  }
}

/** Отказ по лимиту: код доходит до формы и до адреса перенаправления. */
class TooManyAttempts extends CredentialsSignin {
  code = LOGIN_RATE_LIMITED;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adapter: PrismaAdapter(prisma as any),
  pages: { signIn: "/login", error: "/login" },
  session: { strategy: "jwt" },
  jwt: {
    async decode(params) {
      const token = await defaultJwtDecode(params);
      if (!token?.sub) return null;
      let current: { sessionVersion: number } | null;
      try {
        current = await prisma.user.findUnique({
          where: { id: token.sub },
          select: { sessionVersion: true },
        });
      } catch (error) {
        // При временном сбое БД доступ закрывается, но cookie не считается отозванной:
        // обёртка /api/auth/session сохранит её в браузере и вернёт 503.
        markSessionStoreUnavailable();
        console.error("session version lookup failed", error);
        return null;
      }
      // Выпущенные до миграции сессии действуют до первого отзыва.
      // Проверка в decode (а не только в callbacks.jwt) закрывает
      // handleLoginOrRegister в OAuth-колбэке, который декодирует cookie
      // напрямую в обход callbacks.jwt.
      return current && current.sessionVersion === (token.sessionVersion ?? 0)
        ? token
        : null;
    },
  },
  providers: [
    // Без ключей Google не подключается (#124): кнопка на /login смотрит на
    // то же условие.
    ...(googleConfigured() ? [Google] : []),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        if (typeof credentials.email !== "string" || typeof credentials.password !== "string") {
          return null;
        }

        const email = credentials.email.trim().toLowerCase();
        const password = credentials.password;

        // Границы те же, что у регистрации (#117): такой аккаунт не мог
        // появиться, и до лимита, базы и bcrypt запрос не идёт. Длинный пароль
        // отклоняется, а не обрезается: иначе bcrypt принял бы любой хвост
        // после 72-го байта. Нижней границы пароля здесь нет — аккаунты,
        // заведённые при прежнем минимуме в 6 символов, входят как раньше.
        if (email.length > EMAIL_MAX_LENGTH || !passwordFits(password)) return null;

        // Лимит — здесь, а не в форме: адрес входа библиотеки принимает
        // запросы и напрямую. Заблокированная попытка до базы и bcrypt не идёт.
        // Резерв — сразу после адреса, без await между проверкой и резервом:
        // иначе волна параллельных запросов проходит лимит, пока первый ещё
        // проверяет пароль, и bcrypt грузит единственный поток событий (#214).
        const ip = await getClientIp();
        const releaseAttempt = loginTryReserve(ip, email);
        if (!releaseAttempt) throw new TooManyAttempts();

        try {
          // Explicitly request password to avoid Prisma extension omission if configured
          const user = await prisma.user.findUnique({
            where: { email },
            select: {
              id: true,
              name: true,
              email: true,
              password: true,
              sessionVersion: true,
              image: true,
            }
          });

          // Constant time response
          if (!user || !user.password) {
            await bcrypt.compare(password, DUMMY_HASH);
            loginFailed(ip, email);
            return null;
          }

          const isValid = await bcrypt.compare(password, user.password);
          if (!isValid) {
            loginFailed(ip, email);
            return null;
          }
          loginSucceeded(ip, email);

          // Do not return password to JWT
          return {
            id: user.id,
            sessionVersion: user.sessionVersion,
            name: user.name,
            email: user.email,
            image: user.image,
          };
        } finally {
          releaseAttempt();
        }
      },
    }),
  ],
  callbacks: {
    async session({ session, token }) {
      if (token.sub && session.user) {
        session.user.id = token.sub;
      }
      session.sessionVersion = Number(token.sessionVersion ?? 0);
      session.signedInAt = Number(token.signedInAt ?? 0);
      return session;
    },
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        // Версия из той же строки, по которой проверялся пароль. Параллельная
        // смена пароля не должна дать старому входу новую версию.
        token.sessionVersion = user.sessionVersion ?? 0;
        token.signedInAt = Date.now();
        return token;
      }
      return token.sub ? token : null;
    },
  },
});
