import { changePassword, deleteAccount, revokeAllSessions } from "./account";

const auth = jest.fn();
const findUnique = jest.fn();
const updateMany = jest.fn();
const deleteMany = jest.fn();
const compare = jest.fn();
const hash = jest.fn();
let clientIp = "192.0.2.1";
let testCounter = 0;

jest.mock("@/auth", () => ({ auth: () => auth() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: (...args: unknown[]) => findUnique(...args),
      updateMany: (...args: unknown[]) => updateMany(...args),
      deleteMany: (...args: unknown[]) => deleteMany(...args),
    },
  },
}));
jest.mock("@/lib/rate-limit", () => ({
  ...jest.requireActual("@/lib/rate-limit"),
  getClientIp: () => clientIp,
}));
jest.mock("bcryptjs", () => ({
  compare: (...args: unknown[]) => compare(...args),
  hash: (...args: unknown[]) => hash(...args),
}));

const session = { user: { id: "me" }, sessionVersion: 3 };
const where = { id: "me", sessionVersion: 3 };

function formWith(fields: Record<string, string>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
}

const passwordForm = (overrides: Record<string, string> = {}) =>
  formWith({ accountId: "me", currentPassword: "old", newPassword: "new-pass", ...overrides });

const deleteForm = (overrides: Record<string, string> = {}) =>
  formWith({ accountId: "me", deletePassword: "old", confirm: "УДАЛИТЬ", ...overrides });

beforeEach(() => {
  jest.clearAllMocks();
  testCounter += 1;
  clientIp = `198.51.100.${testCounter}`;
  auth.mockResolvedValue(session);
  findUnique.mockResolvedValue({ email: "owner@example.test", password: "hash" });
  updateMany.mockResolvedValue({ count: 1 });
  deleteMany.mockResolvedValue({ count: 1 });
  compare.mockResolvedValue(true);
  hash.mockResolvedValue("new-hash");
});

it("гость не может сменить пароль, отозвать сеансы или удалить аккаунт", async () => {
  auth.mockResolvedValue(null);
  expect(await changePassword(passwordForm())).toHaveProperty("error");
  expect(await revokeAllSessions("me")).toHaveProperty("error");
  expect(await deleteAccount(deleteForm())).toHaveProperty("error");
  expect(findUnique).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
  expect(deleteMany).not.toHaveBeenCalled();
});

it("смена аккаунта между вкладками не позволяет затронуть чужой аккаунт", async () => {
  auth.mockResolvedValue({ user: { id: "user-b" }, sessionVersion: 0, signedInAt: Date.now() });
  findUnique.mockResolvedValue({ email: "b@example.test", password: null });

  expect(await changePassword(passwordForm({ accountId: "user-a" }))).toEqual({
    error: "Аккаунт в браузере изменился. Обновите страницу.",
  });
  expect(await revokeAllSessions("user-a")).toEqual({
    error: "Аккаунт в браузере изменился. Обновите страницу.",
  });
  expect(await deleteAccount(deleteForm({ accountId: "user-a" }))).toEqual({
    error: "Аккаунт в браузере изменился. Обновите страницу.",
  });
  expect(await deleteAccount(deleteForm({ accountId: "" }))).toEqual({
    error: "Аккаунт в браузере изменился. Обновите страницу.",
  });
  expect(findUnique).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
  expect(deleteMany).not.toHaveBeenCalled();
});

it("смена пароля проверяет текущий пароль, хеширует с cost 12 и атомарно отзывает сеансы", async () => {
  expect(await changePassword(passwordForm())).toEqual({ success: true });
  expect(findUnique).toHaveBeenCalledWith({
    where,
    select: { password: true, email: true },
  });
  expect(compare).toHaveBeenCalledWith("old", "hash");
  expect(hash).toHaveBeenCalledWith("new-pass", 12);
  expect(updateMany).toHaveBeenCalledWith({
    where,
    data: { password: "new-hash", sessionVersion: { increment: 1 } },
  });

  updateMany.mockResolvedValueOnce({ count: 0 });
  expect(await changePassword(passwordForm())).toHaveProperty("error");
});

it.each(["short", "я".repeat(37)])("недопустимая длина нового пароля %s отклоняется", async (newPassword) => {
  expect(await changePassword(passwordForm({ newPassword }))).toHaveProperty("error");
  expect(findUnique).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
});

it("совпадение нового пароля с текущим отклоняется", async () => {
  expect(await changePassword(passwordForm({ currentPassword: "same-pass", newPassword: "same-pass" }))).toHaveProperty("error");
  expect(findUnique).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
});

it("отзыв сеансов повышает версию с проверкой текущей и учитывает гонку", async () => {
  expect(await revokeAllSessions("me")).toEqual({ success: true });
  expect(updateMany).toHaveBeenCalledWith({
    where,
    data: { sessionVersion: { increment: 1 } },
  });

  updateMany.mockResolvedValueOnce({ count: 0 });
  expect(await revokeAllSessions("me")).toHaveProperty("error");
});

it("удаление требует подтверждения УДАЛИТЬ и верного поля deletePassword", async () => {
  expect(await deleteAccount(deleteForm({ confirm: "" }))).toHaveProperty("error");
  expect(findUnique).not.toHaveBeenCalled();

  compare.mockResolvedValueOnce(false);
  expect(await deleteAccount(deleteForm({ deletePassword: "wrong" }))).toHaveProperty("error");
  expect(compare).toHaveBeenCalledWith("wrong", "hash");
  expect(deleteMany).not.toHaveBeenCalled();

  expect(await deleteAccount(deleteForm({ deletePassword: "right" }))).toEqual({ success: true });
  expect(compare).toHaveBeenLastCalledWith("right", "hash");
  expect(deleteMany).toHaveBeenCalledWith({ where });

  deleteMany.mockResolvedValueOnce({ count: 0 });
  expect(await deleteAccount(deleteForm())).toHaveProperty("error");
});

it("аккаунт без пароля требует недавнего внешнего входа для удаления и не меняет пароль", async () => {
  findUnique.mockResolvedValue({ email: "oauth@example.test", password: null });
  expect(await deleteAccount(deleteForm())).toHaveProperty("error");

  auth.mockResolvedValue({ ...session, signedInAt: Date.now() - 310_000 });
  expect(await deleteAccount(deleteForm())).toHaveProperty("error");
  expect(deleteMany).not.toHaveBeenCalled();

  auth.mockResolvedValue({ ...session, signedInAt: Date.now() });
  expect(await changePassword(passwordForm())).toHaveProperty("error");
  expect(updateMany).not.toHaveBeenCalled();

  expect(await deleteAccount(deleteForm())).toEqual({ success: true });
  expect(deleteMany).toHaveBeenCalledWith({ where });
});

it("после пяти ошибок ввод пароля блокируется для обеих операций", async () => {
  compare.mockResolvedValue(false);
  for (let i = 0; i < 5; i++) await changePassword(passwordForm());
  expect(await deleteAccount(deleteForm())).toMatchObject({
    error: expect.stringContaining("Слишком много"),
  });
  expect(compare).toHaveBeenCalledTimes(5);
  expect(updateMany).not.toHaveBeenCalled();
  expect(deleteMany).not.toHaveBeenCalled();
});

it("сбой базы логируется и возвращает понятную ошибку", async () => {
  const logged = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(await changePassword(passwordForm())).toHaveProperty("error");
    expect(logged).toHaveBeenCalledWith("changePassword failed", expect.any(Error));

    updateMany.mockRejectedValueOnce(new Error("db down"));
    expect(await revokeAllSessions("me")).toHaveProperty("error");
    expect(logged).toHaveBeenCalledWith("revokeAllSessions failed", expect.any(Error));

    findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(await deleteAccount(deleteForm())).toHaveProperty("error");
    expect(logged).toHaveBeenCalledWith("deleteAccount failed", expect.any(Error));
  } finally {
    logged.mockRestore();
  }
});
