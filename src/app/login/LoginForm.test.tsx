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
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
let searchParams = new URLSearchParams();

jest.mock("next-auth/react", () => ({ signIn: (...args: unknown[]) => signIn(...args) }));
jest.mock("next/navigation", () => ({ useSearchParams: () => searchParams }));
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
  beforeEach(() => {
    signIn.mockClear();
    searchParams = new URLSearchParams();
  });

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

describe("LoginForm: ошибки внешнего входа (#125)", () => {
  beforeEach(() => {
    loginUser.mockReset();
    searchParams = new URLSearchParams();
  });

  it("показывает русское сообщение для OAuthAccountNotLinked", () => {
    searchParams = new URLSearchParams("error=OAuthAccountNotLinked");
    render(<LoginForm google />);

    expect(screen.getByRole("alert").textContent).toBe(
      "Внешний вход не связан с этим аккаунтом. Используйте прежний способ входа."
    );
  });

  it("показывает общее русское сообщение для прочей ошибки OAuth", () => {
    searchParams = new URLSearchParams("error=AccessDenied");
    render(<LoginForm google />);

    expect(screen.getByRole("alert").textContent).toBe("Не удалось войти. Попробуйте ещё раз.");
  });

  it("после ошибки отправки формы скрывает ошибку из URL — остаётся один alert", async () => {
    searchParams = new URLSearchParams("error=OAuthAccountNotLinked");
    loginUser.mockResolvedValue({ error: "Неверный email или пароль" });
    render(<LoginForm google />);
    await fillAndSubmit();

    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0].textContent).toBe("Неверный email или пароль");
    });
  });
});

describe("LoginForm: действие входа не ответило (#137)", () => {
  beforeEach(() => loginUser.mockReset());

  it("соединение сброшено — русское сообщение и кнопка снова активна", async () => {
    loginUser.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    // Кнопка гаснет по useFormStatus и возвращается на коммите позже алерта —
    // оба ожидания в одном waitFor, иначе между ними гоночная щель.
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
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

/*
  #203: пока ответ не пришёл, форма обязана показывать загрузку и допускать
  ровно одну отправку. Загрузка, включаемая внутри самого действия, при
  задержанном ответе не успевает дойти до кнопки: второй клик или Enter шлют
  повторный вход и расходуют лимитную попытку.
*/
describe("LoginForm: отправка пока ждёт ответ (#203)", () => {
  beforeEach(() => loginUser.mockReset());

  it("ответ задержан — загрузка и одна отправка; после отказа доступна новая", async () => {
    let answer: (value?: { error?: string }) => void = () => {};
    loginUser.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    const { container } = render(<LoginForm google={false} />);
    await user.type(screen.getByLabelText("Электронная почта"), "a@b.by");
    await user.type(screen.getByLabelText("Пароль"), "secret123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(loginUser).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    // Повторный щелчок и Enter (он зовёт requestSubmit) во время ожидания
    // обязаны игнорироваться до ответа, а загрузка — не сниматься.
    await user.click(screen.getByRole("button", { name: "Загрузка..." }));
    act(() => container.querySelector("form")!.requestSubmit());
    expect(loginUser).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    answer({ error: "Неверная почта или пароль" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy(),
    );
    expect(screen.getByRole("alert").textContent).toBe("Неверная почта или пароль");

    // Отказ — не тупик: следующая отправка уходит. Завершившееся действие
    // формы React по штату очищает поля, поэтому пользователь вводит их
    // заново — как в браузере; change вместо type, чтобы сброс не
    // разъезжался с трекингом значений в jsdom.
    fireEvent.change(screen.getByLabelText("Электронная почта"), { target: { value: "a@b.by" } });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "secret123" } });
    await user.click(screen.getByRole("button", { name: "Войти" }));
    expect(loginUser).toHaveBeenCalledTimes(2);
    answer();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy(),
    );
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
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(loginUser).toHaveBeenCalledTimes(2));
    expect(container).toBeTruthy();
  });
});
