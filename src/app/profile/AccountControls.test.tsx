/**
 * @jest-environment jsdom
 */

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const signOut = jest.fn();
const changePassword = jest.fn();
const revokeAllSessions = jest.fn();
const deleteAccount = jest.fn();

jest.mock("next-auth/react", () => ({ signOut: (...args: unknown[]) => signOut(...args) }));
jest.mock("@/actions/account", () => ({
  changePassword: (...args: unknown[]) => changePassword(...args),
  revokeAllSessions: (...args: unknown[]) => revokeAllSessions(...args),
  deleteAccount: (...args: unknown[]) => deleteAccount(...args),
}));
// Модуль создаёт TextEncoder при загрузке, а в jsdom его нет.
jest.mock("@/lib/credentialLimits", () => ({
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_BYTES: 72,
}));

import AccountControls from "./AccountControls";

beforeEach(() => {
  jest.clearAllMocks();
  signOut.mockResolvedValue(undefined);
  changePassword.mockResolvedValue({ success: true });
  revokeAllSessions.mockResolvedValue({ success: true });
  deleteAccount.mockResolvedValue({ success: true });
});

describe("AccountControls: аккаунт с паролем", () => {
  it("показывает ошибку строго внутри вызванной формы", async () => {
    changePassword.mockResolvedValue({ error: "Неверный текущий пароль." });
    const user = userEvent.setup();
    render(<AccountControls accountId="user-a" hasPassword />);

    await user.click(screen.getByText("Сменить пароль"));
    const passwordForm = screen.getByLabelText("Текущий пароль").closest("form")!;
    await user.type(screen.getByLabelText("Текущий пароль"), "old-pass");
    await user.type(screen.getByLabelText("Новый пароль"), "new-pass-1");
    await user.click(within(passwordForm).getByRole("button", { name: "Сохранить пароль" }));

    await waitFor(() =>
      expect(within(passwordForm).getByRole("alert").textContent).toBe("Неверный текущий пароль.")
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("смена пароля и отзыв сеансов передают accountId и уводят на /login", async () => {
    const user = userEvent.setup();
    render(<AccountControls accountId="user-a" hasPassword />);

    await user.click(screen.getByText("Сменить пароль"));
    await user.type(screen.getByLabelText("Текущий пароль"), "old-pass");
    await user.type(screen.getByLabelText("Новый пароль"), "new-pass-1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login" }));
    const passwordForm = changePassword.mock.calls[0][0] as FormData;
    expect(passwordForm.get("accountId")).toBe("user-a");

    signOut.mockClear();
    await user.click(screen.getByRole("button", { name: "Завершить все сеансы" }));
    await waitFor(() => expect(revokeAllSessions).toHaveBeenCalledWith("user-a"));
    await waitFor(() => expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login" }));
  });

  it("удаление аккаунта передаёт accountId и уводит на главную", async () => {
    const user = userEvent.setup();
    render(<AccountControls accountId="user-a" hasPassword />);

    await user.click(screen.getByText("Удалить аккаунт"));
    await user.type(screen.getByLabelText("Пароль для удаления"), "old-pass");
    await user.type(screen.getByLabelText("Введите УДАЛИТЬ"), "УДАЛИТЬ");
    await user.click(screen.getByRole("button", { name: "Удалить навсегда" }));

    await waitFor(() => expect(deleteAccount).toHaveBeenCalledTimes(1));
    const form = deleteAccount.mock.calls[0][0] as FormData;
    expect(form.get("accountId")).toBe("user-a");
    await waitFor(() => expect(signOut).toHaveBeenCalledWith({ redirectTo: "/" }));
  });
});

describe("AccountControls: аккаунт без пароля", () => {
  it("скрывает смену пароля и поле пароля удаления, удаляет после подтверждения", async () => {
    const user = userEvent.setup();
    render(<AccountControls accountId="user-oauth" hasPassword={false} />);

    expect(screen.queryByText("Сменить пароль")).toBeNull();
    await user.click(screen.getByText("Удалить аккаунт"));
    expect(screen.queryByLabelText("Пароль для удаления")).toBeNull();
    expect(
      screen.getByText("Для удаления нужно войти в аккаунт в последние пять минут.")
    ).toBeTruthy();

    await user.type(screen.getByLabelText("Введите УДАЛИТЬ"), "УДАЛИТЬ");
    await user.click(screen.getByRole("button", { name: "Удалить навсегда" }));

    await waitFor(() => expect(deleteAccount).toHaveBeenCalledTimes(1));
    const form = deleteAccount.mock.calls[0][0] as FormData;
    expect(form.get("accountId")).toBe("user-oauth");
    await waitFor(() => expect(signOut).toHaveBeenCalledWith({ redirectTo: "/" }));
  });
});
