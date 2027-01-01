/**
 * Чтение сессии не продлевает её (#104): ответ `GET /api/auth/session`
 * уходит без установок cookie сессии, иначе запрос, который был в пути во
 * время выхода, возвращал бы её после выхода. Очистку битой cookie
 * (пустое значение) библиотека пропускает к клиенту (#227). При сбое БД
 * вырезаются и очищающие cookie, чтобы не завершить действующую сессию (#125).
 */

import {
  isSessionRead,
  markSessionStoreUnavailable,
  runSessionCheck,
  withoutSessionCookies,
} from "./sessionRefresh";

const SESSION = "authjs.session-token=eyJ.new; Path=/; Expires=Wed, 27 Oct 2026 00:00:00 GMT; HttpOnly; SameSite=Lax";
const SECURE_CHUNK = "__Secure-authjs.session-token.0=eyJ.part; Path=/; HttpOnly; Secure; SameSite=Lax";
const CSRF = "authjs.csrf-token=abc%7Cdef; Path=/; HttpOnly; SameSite=Lax";
// Так Auth.js снимает нечитаемую cookie сессии (#227): пустое значение и
// Max-Age=0 — браузер обязан удалить cookie. Формат — sessionStore.clean().
const CLEAR = "authjs.session-token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax";
const CLEAR_CHUNK_0 = "__Secure-authjs.session-token.0=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
const CLEAR_CHUNK_1 = "__Secure-authjs.session-token.1=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Secure; SameSite=Lax";

function authResponse(cookies: string[]) {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "private, no-cache, no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify({ user: { name: "Кубист" } }), { status: 200, headers });
}

describe("isSessionRead", () => {
  it("узнаёт чтение сессии", () => {
    expect(isSessionRead(new Request("http://localhost:3000/api/auth/session"))).toBe(true);
  });

  it("не трогает остальные адреса библиотеки", () => {
    for (const action of ["csrf", "providers", "signout", "callback/credentials", "signin"]) {
      expect(isSessionRead(new Request(`http://localhost:3000/api/auth/${action}`))).toBe(false);
    }
  });
});

describe("withoutSessionCookies", () => {
  it("убирает cookie сессии, в том числе защищённые и разбитые на части", async () => {
    const response = withoutSessionCookies(authResponse([SESSION, SECURE_CHUNK]));

    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("оставляет прочие cookie, тело, статус и заголовки", async () => {
    const response = withoutSessionCookies(authResponse([CSRF, SESSION]));

    expect(response.headers.getSetCookie()).toEqual([CSRF]);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache, no-store");
    expect(await response.json()).toEqual({ user: { name: "Кубист" } });
  });

  // #227: при нечитаемой cookie (смена AUTH_SECRET, обрыв) библиотека шлёт
  // удаление, чтобы браузер перестал таскать битую cookie и плодить
  // JWTSessionError. Вырезали её вместе с продлением — симптом вечен.
  it("пропускает очищающую cookie сессии: пустое значение и Max-Age=0", () => {
    const response = withoutSessionCookies(authResponse([CLEAR, CSRF]));

    expect(response.headers.getSetCookie()).toEqual([CLEAR, CSRF]);
  });

  it("при продлении с уменьшением числа кусков вырезает и установки, и очистку прежних", () => {
    // sessionStore.chunk() при продлении валидной чанкованной сессии, когда
    // новый JWT умещается в меньшее число кусков, в одном ответе ставит новые
    // непустые куски и снимает прежние лишние. Пропущенная очистка удалила бы
    // часть действующей сессии в браузере без замены — JWT битый, следующий
    // запрос выкидывает с JWTSessionError.
    const response = withoutSessionCookies(authResponse([SECURE_CHUNK, CLEAR_CHUNK_1]));

    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("пропускает очистку кусков без установки: чистый выход", () => {
    const response = withoutSessionCookies(authResponse([CLEAR_CHUNK_0, CLEAR_CHUNK_1, CSRF]));

    expect(response.headers.getSetCookie()).toEqual([CLEAR_CHUNK_0, CLEAR_CHUNK_1, CSRF]);
  });

  it("stripAll вырезает даже очищающие cookie сессии и меняет статус ответа (#125)", () => {
    const response = withoutSessionCookies(
      authResponse([CLEAR, CLEAR_CHUNK_0, CLEAR_CHUNK_1, CSRF]),
      { stripAll: true, status: 503 }
    );

    expect(response.status).toBe(503);
    expect(response.headers.getSetCookie()).toEqual([CSRF]);
  });
});

describe("runSessionCheck", () => {
  it("изолирует признак сбоя БД между параллельными проверками", async () => {
    const [failed, ok] = await Promise.all([
      runSessionCheck(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        markSessionStoreUnavailable();
        return "fail";
      }),
      runSessionCheck(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return "ok";
      }),
    ]);

    expect(failed).toEqual({ result: "fail", storeUnavailable: true });
    expect(ok).toEqual({ result: "ok", storeUnavailable: false });
  });
});
