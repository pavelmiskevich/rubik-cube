import { manageAccount } from "./account";

const auth = jest.fn();
const findUnique = jest.fn();
const updateMany = jest.fn();
const deleteMany = jest.fn();
const compare = jest.fn();

jest.mock("@/auth", () => ({ auth: () => auth() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: {
    findUnique: () => findUnique(),
    updateMany: (args: unknown) => updateMany(args),
    deleteMany: (args: unknown) => deleteMany(args),
  } },
}));
jest.mock("@/lib/rate-limit", () => ({
  ...jest.requireActual("@/lib/rate-limit"),
  getClientIp: () => "192.0.2.125",
}));
jest.mock("bcryptjs", () => ({
  compare: () => compare(), hash: () => "new-hash",
}));

const session = { user: { id: "me" }, sessionVersion: 3 };
const where = { id: "me", sessionVersion: 3 };
function submit(operation: string, overrides: Record<string, string> = {}) {
  const form = new FormData();
  Object.entries({
    operation, currentPassword: "old", newPassword: "new-pass",
    deletePassword: "old", confirm: "УДАЛИТЬ", ...overrides,
  }).forEach(([k, v]) => form.set(k, v));
  return manageAccount(form);
}

beforeEach(() => {
  jest.clearAllMocks();
  auth.mockResolvedValue(session);
  findUnique.mockResolvedValue({ email: "owner@example.test", password: "hash" });
  updateMany.mockResolvedValue({ count: 1 });
  deleteMany.mockResolvedValue({ count: 1 });
  compare.mockResolvedValue(true);
});

it("гость не завершает чужие сеансы", async () => {
  auth.mockResolvedValue(null);
  expect(await submit("revoke")).toHaveProperty("error");
  expect(updateMany).not.toHaveBeenCalled();
});

it("смена пароля атомарно отзывает все сеансы и учитывает параллельный отзыв", async () => {
  expect(await submit("password")).toEqual({ success: true });
  expect(updateMany).toHaveBeenCalledWith({
    where, data: { password: "new-hash", sessionVersion: { increment: 1 } },
  });
  updateMany.mockResolvedValue({ count: 0 });
  expect(await submit("password")).toHaveProperty("error");
});

it.each(["short", "я".repeat(37)])("недопустимая длина нового пароля", async (newPassword) => {
  expect(await submit("password", { newPassword })).toHaveProperty("error");
  expect(updateMany).not.toHaveBeenCalled();
});

it("отзывает сеансы без изменения пароля", async () => {
  expect(await submit("revoke")).toEqual({ success: true });
  expect(updateMany).toHaveBeenCalledWith({ where, data: { sessionVersion: { increment: 1 } } });
});

it("удаление требует пароля и явного подтверждения", async () => {
  expect(await submit("delete", { confirm: "" })).toHaveProperty("error");
  compare.mockResolvedValueOnce(false);
  expect(await submit("delete")).toHaveProperty("error");
  expect(deleteMany).not.toHaveBeenCalled();
  expect(await submit("delete")).toEqual({ success: true });
  expect(deleteMany).toHaveBeenCalledWith({ where });
});

it("без пароля нужен недавний внешний вход и нельзя установить пароль", async () => {
  findUnique.mockResolvedValue({ password: null });
  expect(await submit("delete")).toHaveProperty("error");
  auth.mockResolvedValue({ ...session, signedInAt: Date.now() - 310_000 });
  expect(await submit("delete")).toHaveProperty("error");
  expect(deleteMany).not.toHaveBeenCalled();
  auth.mockResolvedValue({ ...session, signedInAt: Date.now() });
  expect(await submit("password")).toHaveProperty("error");
  expect(await submit("delete")).toEqual({ success: true });
});

it("после пяти ошибок ввод пароля блокируется для обеих операций", async () => {
  compare.mockResolvedValue(false);
  for (let i = 0; i < 5; i++) await submit("password");
  expect(await submit("delete")).toMatchObject({ error: expect.stringContaining("Слишком много") });
  expect(compare).toHaveBeenCalledTimes(5);
  expect(updateMany).not.toHaveBeenCalled();
});
