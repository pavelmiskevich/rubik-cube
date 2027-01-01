import type { NextRequest } from "next/server";
import { handlers } from "@/auth";
import {
  isSessionRead,
  runSessionCheck,
  withoutSessionCookies,
} from "@/lib/sessionRefresh";

/**
 * Чтение сессии не ставит её cookie — иначе оно может отменить выход (#104).
 * При временном сбое БД библиотека трактует исключение в jwt.decode как битый
 * токен и шлёт очистку cookie: здесь очистка вырезается и возвращается 503,
 * чтобы действующая сессия пережила таймаут базы (#125).
 */
async function handleSessionRead(
  request: NextRequest,
  handler: (req: NextRequest) => Promise<Response>
) {
  if (!isSessionRead(request)) return handler(request);
  const { result: response, storeUnavailable } = await runSessionCheck(() =>
    handler(request)
  );
  return storeUnavailable
    ? withoutSessionCookies(response, { stripAll: true, status: 503 })
    : withoutSessionCookies(response);
}

export async function GET(request: NextRequest) {
  return handleSessionRead(request, handlers.GET);
}

export async function POST(request: NextRequest) {
  return handleSessionRead(request, handlers.POST);
}
