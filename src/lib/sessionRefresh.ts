import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Чтение сессии не продлевает её (#104).
 *
 * Библиотека в ответе на `GET /api/auth/session` переподписывает JWT и заново
 * ставит cookie сессии — так она сдвигает срок входа. Клиент спрашивает
 * сессию при каждой загрузке страницы, и если такой запрос был в пути во
 * время выхода, его ответ приходил после выхода и возвращал cookie: человек
 * нажимал «Выйти» и оставался вошедшим.
 *
 * Поэтому из ответа чтения сессии установки cookie сессии убираются: её
 * пишут только вход и выход, и опоздавший запрос ничего не воскресит. Цена
 * принята владельцем: вход живёт `maxAge` от момента входа (по умолчанию
 * 30 дней), а не от последнего визита. Очистку битой cookie оставляем (#227).
 */

/**
 * Имя cookie сессии в любом виде: `authjs.`/`__Secure-`, целиком или частями
 * `.0`, `.1`, — и её значение (группа 3): пустое означает удаление cookie.
 */
const SESSION_COOKIE = /^(__Secure-)?authjs\.session-token(\.\d+)?=([^;]*)/;

type SessionCheckState = { storeUnavailable: boolean };

/*
  Контекст на globalThis по той же причине, что и prisma / rate-limit:
  Next собирает маршруты и auth.ts в разные слои с отдельной копией модуля.
*/
const globalForSessionCheck = globalThis as unknown as {
  sessionCheckStorage?: AsyncLocalStorage<SessionCheckState>;
};
const sessionCheckStorage = (globalForSessionCheck.sessionCheckStorage ??=
  new AsyncLocalStorage<SessionCheckState>());

/** Выполняет проверку сессии и сообщает, падала ли база при чтении версии. */
export async function runSessionCheck<T>(
  fn: () => Promise<T>
): Promise<{ result: T; storeUnavailable: boolean }> {
  const state: SessionCheckState = { storeUnavailable: false };
  const result = await sessionCheckStorage.run(state, fn);
  return { result, storeUnavailable: state.storeUnavailable };
}

/** Помечает текущий запрос как столкнувшийся со сбоем БД при проверке версии сессии. */
export function markSessionStoreUnavailable(): void {
  const state = sessionCheckStorage.getStore();
  if (state) state.storeUnavailable = true;
}

/** Запрос — чтение сессии, тот, что клиент шлёт при загрузке страницы. */
export function isSessionRead(request: Request): boolean {
  return new URL(request.url).pathname.endsWith("/api/auth/session");
}

/**
 * Тот же ответ без установок cookie сессии; прочие cookie, тело и статус —
 * как были.
 *
 * Очистка сессионной cookie — пустое значение с `Max-Age=0` — проходит к
 * клиенту (#227): так библиотека снимает нечитаемую cookie, например после
 * смены `AUTH_SECRET`. Вырезали и её — браузер вечно шлёт битую cookie, а
 * логи плодятся `JWTSessionError`.
 *
 * Но поштучно фильтровать нельзя: при продлении валидной чанкованной
 * сессии, когда новый JWT умещается в меньшее число кусков, один ответ
 * `chunk()` несёт и новые непустые куски, и очистку прежних лишних.
 * Пропущенная очистка без замены убьёт действующую сессию в браузере. Поэтому
 * сначала смотрим весь ответ: есть хоть одна непустая установка сессионной
 * cookie — вырезаем все сессионные cookie ответа; очистка проходит только
 * одна, без установок (`clean()` при выходе или битой cookie).
 *
 * При временном сбое БД (`stripAll: true`) вырезаются вообще все сессионные
 * cookie, включая очищающие: действующую cookie нельзя удалять из-за таймаута.
 *
 * Опоздавшая очистка (чтение ушло с битой cookie до входа, ответ пришёл
 * после) способна снять и свежий токен. Цена принята: лечится перезагрузкой
 * или повторным входом, тогда как без очистки битая cookie не уходит вовсе.
 */
export function withoutSessionCookies(
  response: Response,
  options?: { stripAll?: boolean; status?: number }
): Response {
  const headers = new Headers(response.headers);
  headers.delete("Set-Cookie");
  const cookies = response.headers.getSetCookie();
  const hasSessionInstall =
    options?.stripAll === true ||
    cookies.some((cookie) => {
      const session = SESSION_COOKIE.exec(cookie);
      return session !== null && session[3] !== "";
    });
  for (const cookie of cookies) {
    const session = SESSION_COOKIE.exec(cookie);
    if (session === null || !hasSessionInstall) headers.append("Set-Cookie", cookie);
  }
  const status = options?.status ?? response.status;
  return new Response(response.body, {
    status,
    statusText: options?.status !== undefined ? "" : response.statusText,
    headers,
  });
}
