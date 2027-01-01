import type { NextRequest } from "next/server";
import { markSessionStoreUnavailable } from "@/lib/sessionRefresh";

const handlersGet = jest.fn();
const handlersPost = jest.fn();

jest.mock("@/auth", () => ({
  handlers: {
    GET: (...args: unknown[]) => handlersGet(...args),
    POST: (...args: unknown[]) => handlersPost(...args),
  },
}));

import { GET, POST } from "./route";

const CLEAR =
  "authjs.session-token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax";
const SESSION =
  "authjs.session-token=eyJ.new; Path=/; Expires=Wed, 27 Oct 2026 00:00:00 GMT; HttpOnly; SameSite=Lax";
const CSRF = "authjs.csrf-token=abc%7Cdef; Path=/; HttpOnly; SameSite=Lax";

function makeResponse(body: unknown, cookies: string[]) {
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status: 200, headers });
}

beforeEach(() => {
  handlersGet.mockReset();
  handlersPost.mockReset();
});

it("GET /api/auth/session при подтверждённом отзыве пропускает очистку cookie", async () => {
  handlersGet.mockResolvedValue(makeResponse(null, [CLEAR, CSRF]));

  const res = await GET(new Request("http://localhost:3000/api/auth/session") as NextRequest);

  expect(res.status).toBe(200);
  expect(res.headers.getSetCookie()).toEqual([CLEAR, CSRF]);
});

it("GET и POST /api/auth/session при сбое БД сохраняют cookie и отвечают 503", async () => {
  handlersGet.mockImplementation(async () => {
    markSessionStoreUnavailable();
    return makeResponse(null, [CLEAR, CSRF]);
  });
  handlersPost.mockImplementation(async () => {
    markSessionStoreUnavailable();
    return makeResponse(null, [CLEAR, CSRF]);
  });

  const getRes = await GET(new Request("http://localhost:3000/api/auth/session") as NextRequest);
  expect(getRes.status).toBe(503);
  expect(getRes.headers.getSetCookie()).toEqual([CSRF]);

  const postRes = await POST(
    new Request("http://localhost:3000/api/auth/session", { method: "POST" }) as NextRequest
  );
  expect(postRes.status).toBe(503);
  expect(postRes.headers.getSetCookie()).toEqual([CSRF]);
});

it("GET /api/auth/session при валидной сессии вырезает установку cookie (#104)", async () => {
  handlersGet.mockResolvedValue(makeResponse({ user: { id: "u1" } }, [SESSION, CSRF]));

  const res = await GET(new Request("http://localhost:3000/api/auth/session") as NextRequest);

  expect(res.status).toBe(200);
  expect(res.headers.getSetCookie()).toEqual([CSRF]);
});

it("прочие маршруты не перехватываются", async () => {
  const providersRes = makeResponse({ credentials: {} }, [SESSION]);
  const signoutRes = makeResponse({}, [CLEAR]);
  handlersGet.mockResolvedValue(providersRes);
  handlersPost.mockResolvedValue(signoutRes);

  expect(await GET(new Request("http://localhost:3000/api/auth/providers") as NextRequest)).toBe(
    providersRes
  );
  expect(
    await POST(
      new Request("http://localhost:3000/api/auth/signout", { method: "POST" }) as NextRequest
    )
  ).toBe(signoutRes);
});
