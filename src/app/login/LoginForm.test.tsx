/**
 * @jest-environment jsdom
 */

/*
  Кнопка входа через Google и разделитель «Или» — только когда провайдер
  подключён (#124). Без ключей кнопка вела на страницу ошибки Google. Сквозной
  тест этого не увидит: в CI ключи заданы заглушками.

  Вторая группа проверок (#137): действие входа не всегда отвечает — соединение
  сброшено, сайт кратковременно недоступен. Исключение из действия не должно
  оставлять форму с залипшей кнопкой «Загрузка...». Но служебную ошибку
  NEXT_REDIRECT на успешном входе форма глотать не вправе: на странице её
  ловит AppRouter на window 'error'/'unhandledrejection' и уходит по адресу,
  для этого она должна дойти до React из обработчика.
*/

import { Component, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
  Граница ошибок для проверки, что служебный NEXT_REDIRECT долетает из формы
  наверх: в приложении его перехватывает роутер, в тесте роль роутера — эта
  граница, показывающая digest пойманной ошибки.
*/
class CatchBoundary extends Component<{ children: ReactNode }, { digest: string | null }> {
  state: { digest: string | null } = { digest: null };

  static getDerivedStateFromError(error: unknown) {
    const digest = (error as { digest?: unknown } | null)?.digest;
    return { digest: typeof digest === "string" ? digest : String(error) };
  }

  render() {
    if (this.state.digest !== null) {
      return <p data-testid="caught">{this.state.digest}</p>;
    }
    return this.props.children;
  }
}

const signIn = jest.fn();
const loginUser = jest.fn();

jest.mock("next-auth/react", () => ({ signIn: (...args: unknown[]) => signIn(...args) }));
jest.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock("@/actions/auth", () => ({ loginUser: (...args: unknown[]) => loginUser(...args) }));
// Модуль создаёт TextEncoder при загрузке, а в jsdom его нет; форме нужна
// только эта константа.
jest.mock("@/lib/credentialLimits", () => ({ EMAIL_MAX_LENGTH: 254 }));

import LoginForm from "./LoginForm";

const googleButton = () => screen.queryByRole("button", { name: "Войти через Google" });

const NETWORK_ERROR = "Не получилось связаться с сайтом, попробуйте ещё раз";

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Электронная почта"), "a@b.by");
  await user.type(screen.getByLabelText("Пароль"), "secret123");
  await user.click(screen.getByRole("button", { name: "Войти" }));
}

describe("LoginForm: вход через Google", () => {
  beforeEach(() => signIn.mockClear());

  it("без провайдера кнопки и разделителя нет", () => {
    render(<LoginForm google={false} />);

    expect(googleButton()).toBeNull();
    expect(screen.queryByText("Или")).toBeNull();
    expect(screen.getByRole("button", { name: "Войти" })).toBeTruthy();
  });

  it("с провайдером кнопка есть и ведёт во вход через Google", async () => {
    render(<LoginForm google />);

    expect(screen.getByText("Или")).toBeTruthy();
    await userEvent.click(googleButton()!);
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/profile" });
  });
});

describe("LoginForm: действие входа не ответило (#137)", () => {
  beforeEach(() => loginUser.mockReset());

  it("соединение сброшено — русское сообщение и кнопка снова активна", async () => {
    loginUser.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));
    expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
  });

  it("служебное перенаправление после входа — не ошибка", async () => {
    // Так на клиентской стороне выглядит успешно завершившийся signIn: ошибка
    // NEXT_REDIRECT долетает из действия, и роутер уходит по нему на /profile.
    // Выше формы в тесте — граница ошибок, подменяющая перехват роутера: она
    // обязана увидеть служебную ошибку, а форма при этом молчит (без alert).
    const redirectError = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/profile;307;",
    });
    loginUser.mockRejectedValue(redirectError);
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <CatchBoundary>
          <LoginForm google={false} />
        </CatchBoundary>,
      );
      await fillAndSubmit();

      await waitFor(() =>
        expect(screen.getByTestId("caught").textContent).toBe("NEXT_REDIRECT;replace;/profile;307;"),
      );
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      logged.mockRestore();
    }
  });
});

describe("LoginForm: поля после сбоя (#204)", () => {
  beforeEach(() => loginUser.mockReset());

  it("сбой — почту сохраняем, пароль просим ввести заново, повтор проходит", async () => {
    // Сетевой сбой: действие отклонено, форма остаётся открытой с сообщением.
    loginUser.mockRejectedValue(new TypeError("Failed to fetch"));
    const { container } = render(<LoginForm google={false} />);
    await fillAndSubmit();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));

    // Завершённое действие формы React по штату зовёт form.reset(): неуправляемые
    // поля стираются. Почта — управляемая, остаётся; пароль — нет, и о его
    // повторном вводе говорим прямо.
    const email = screen.getByLabelText("Электронная почта") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    expect(email.value).toBe("a@b.by");
    expect(password.value).toBe("");
    expect(screen.getByText(/пароль.*заново/i)).toBeTruthy();

    // Повтор не должен упираться в пустую почту: вводим только пароль заново —
    // change вместо type, чтобы reset не разъезжался с трекингом значений в jsdom.
    fireEvent.change(password, { target: { value: "secret123" } });
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(loginUser).toHaveBeenCalledTimes(2));
    expect(container).toBeTruthy();
  });
});
