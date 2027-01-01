/**
 * @jest-environment jsdom
 */

/*
  Кнопка входа через Google и разделитель «Или» — только когда провайдер
  подключён (#124). Без ключей кнопка вела на страницу ошибки Google. Сквозной
  тест этого не увидит: в CI ключи заданы заглушками.

  Сетевая стойкость (#137): вход не всегда отвечает — соединение сброшено,
  сайт кратковременно недоступен. Исключение не должно оставлять форму с
  залипшей кнопкой «Загрузка...».

  Вход — клиентским signIn, как выход в #104 (#213). Серверное действие с
  мягким переходом не сообщало SessionProvider о входе, и шапка до полной
  перезагрузки показывала «Войти / Регистрация». Значит форма обязана:
   - войти без перезагрузки (signIn с redirect:false обновляет провайдер);
   - сообщить другим вкладкам (getSession рассылает вход по BroadcastChannel);
   - уйти на /profile мягкой навигацией только при подтверждённой сессии.
  Отказ приходит кодом 200, его признаки — в полях ответа error и code
  (url библиотека при отказе обнуляет): по коду rate_limited форма отличает
  лимит подбора (#101) от неверных данных.
*/

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const signIn = jest.fn();
const getSession = jest.fn();
const push = jest.fn();
let searchParams = new URLSearchParams();

jest.mock("next-auth/react", () => ({
  signIn: (...args: unknown[]) => signIn(...args),
  getSession: (...args: unknown[]) => getSession(...args),
}));
jest.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
  useRouter: () => ({ push }),
}));

import LoginForm from "./LoginForm";
import { LOGIN_RATE_LIMITED } from "@/lib/credentialLimits";

/*
  Под полной нагрузкой (несколько jsdom-наборов параллельно) ввод userEvent
  и микротask'и формы не успевают в базовые 5 с — то же, что описано в
  TECHDEBT 12. Набор набором, но залипать здесь нечему: 15 с с запасом.
*/
jest.setTimeout(15000);

const googleButton = () => screen.queryByRole("button", { name: "Войти через Google" });

const NETWORK_ERROR = "Не получилось связаться с сайтом, попробуйте ещё раз";
const TOO_MANY_ATTEMPTS = "Слишком много попыток. Попробуйте позже.";
const GENERIC_ERROR = "Что-то пошло не так";
const SESSION_NOT_CONFIRMED =
  "Не удалось подтвердить сессию. Обновите страницу и попробуйте ещё раз.";

/** Подтверждённая сессия, которую возвращает getSession() после успешного входа. */
const ACTIVE_SESSION = {
  user: { id: "user-1", email: "ivan@example.com" },
  expires: "2099-01-01T00:00:00.000Z",
};

/** Так клиент видит успешный callback: в разобранном адресе ошибки нет. */
const SIGNED_IN = {
  error: undefined,
  code: undefined,
  status: 200,
  ok: true,
  url: "http://localhost/profile",
};

/** Отказ: callback отвечает 200, а ошибка и её код — отдельными полями (url обнулён). */
const refused = (code: string) => ({
  error: "CredentialsSignin",
  code,
  status: 200,
  ok: true,
  url: null,
});

async function fillAndSubmit(email = "ivan@example.com", password = "secret123") {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Электронная почта"), email);
  await user.type(screen.getByLabelText("Пароль"), password);
  await user.click(screen.getByRole("button", { name: "Войти" }));
}

describe("LoginForm: вход через Google", () => {
  beforeEach(() => {
    signIn.mockReset();
    searchParams = new URLSearchParams();
  });

  it("без провайдера кнопки и разделителя нет", () => {
    render(<LoginForm google={false} />);

    expect(googleButton()).toBeNull();
    expect(screen.queryByText("Или")).toBeNull();
    expect(screen.getByRole("button", { name: "Войти" })).toBeTruthy();
  });

  it("с провайдером кнопка есть и зовёт signIn google", async () => {
    render(<LoginForm google />);

    expect(screen.getByText("Или")).toBeTruthy();
    await userEvent.click(googleButton()!);
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/profile" });
  });
});

describe("LoginForm: ошибки внешнего входа (#125)", () => {
  beforeEach(() => {
    signIn.mockReset();
    getSession.mockReset();
    push.mockReset();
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
    signIn.mockResolvedValue(refused("credentials"));
    render(<LoginForm google />);
    await fillAndSubmit();

    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0].textContent).toBe("Неверный email или пароль");
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
  });
});

describe("LoginForm: вход почтой и паролем (#213)", () => {
  beforeEach(() => {
    signIn.mockReset();
    getSession.mockReset();
    push.mockReset();
    searchParams = new URLSearchParams();
  });

  it("успех: переход на профиль без перезагрузки, другие вкладки уведомлены", async () => {
    signIn.mockResolvedValue(SIGNED_IN);
    getSession.mockResolvedValue(ACTIVE_SESSION);
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    expect(signIn).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({
          email: "ivan@example.com",
          password: "secret123",
          redirect: false,
        })
      )
    );
    // signIn обновляет только свою вкладку — о входе сообщает getSession.
    await waitFor(() => expect(getSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/profile"));
    expect(screen.queryByRole("alert")).toBeNull();
    // Кнопка гаснет по useFormStatus и возвращается на коммите позже — ждём.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy()
    );
  });

  it("getSession вернул null — остаётся на /login с ошибкой, не переходит на профиль", async () => {
    signIn.mockResolvedValue(SIGNED_IN);
    getSession.mockResolvedValue(null);
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(SESSION_NOT_CONFIRMED);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
  });

  it("почта нормализуется, пароль уходит как есть", async () => {
    signIn.mockResolvedValue(SIGNED_IN);
    getSession.mockResolvedValue(ACTIVE_SESSION);
    render(<LoginForm google={false} />);
    await fillAndSubmit("  Ivan@Example.COM ", " Secret1 ");

    await waitFor(() =>
      expect(signIn).toHaveBeenCalledWith(
        "credentials",
        expect.objectContaining({ email: "ivan@example.com", password: " Secret1 " })
      )
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/profile"));
  });

  it("отказ по лимиту (код rate_limited) — «Слишком много попыток», входа нет", async () => {
    signIn.mockResolvedValue(refused(LOGIN_RATE_LIMITED));
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    // Кнопка гаснет по useFormStatus и возвращается на коммите позже алерта —
    // оба ожидания в одном waitFor, иначе между ними гоночная щель.
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(TOO_MANY_ATTEMPTS);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("неверные учётные данные — одно сообщение и для адреса, и для пароля", async () => {
    signIn.mockResolvedValue(refused("credentials"));
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Неверный email или пароль");
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
  });

  it("прочая ошибка входа — общее сообщение, а не неверный пароль", async () => {
    // Сбой внутри проверки учётных данных библиотека показывает кодом
    // Configuration без кода лимита; показывать его неверным паролем нельзя.
    signIn.mockResolvedValue({
      error: "Configuration",
      code: undefined,
      status: 200,
      ok: true,
      url: null,
    });
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(GENERIC_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("ошибка CallbackRouteError — тоже общее сообщение", async () => {
    signIn.mockResolvedValue({
      error: "CallbackRouteError",
      code: undefined,
      status: 200,
      ok: true,
      url: null,
    });
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(GENERIC_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("signIn вернул undefined — общее сообщение и без перехода на профиль", async () => {
    signIn.mockResolvedValue(undefined);
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(GENERIC_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("signIn вернул ok:false без ошибки — общее сообщение и без перехода", async () => {
    signIn.mockResolvedValue({ ok: false, error: undefined, status: 500, url: null });
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(GENERIC_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("соединение сброшено — русское сообщение и кнопка снова активна (#137)", async () => {
    signIn.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm google={false} />);
    await fillAndSubmit();

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR);
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
  });
});

/*
  #203: пока ответ не пришёл, форма обязана показывать загрузку и допускать
  ровно одну отправку. Загрузка, включаемая внутри самого действия, при
  задержанном ответе не успевает дойти до кнопки: второй клик или Enter шлют
  повторный вход и расходуют лимитную попытку.
*/
describe("LoginForm: отправка пока ждёт ответ (#203)", () => {
  beforeEach(() => {
    signIn.mockReset();
    getSession.mockReset();
    push.mockReset();
    searchParams = new URLSearchParams();
  });

  it("ответ задержан — загрузка и одна отправка; после отказа доступна новая", async () => {
    let answer: (value: typeof SIGNED_IN | ReturnType<typeof refused>) => void = () => {};
    signIn.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    getSession.mockResolvedValue(ACTIVE_SESSION);
    const user = userEvent.setup();
    const { container } = render(<LoginForm google={false} />);
    await user.type(screen.getByLabelText("Электронная почта"), "ivan@example.com");
    await user.type(screen.getByLabelText("Пароль"), "secret123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    // Повторный щелчок и Enter (он зовёт requestSubmit) во время ожидания
    // обязаны игнорироваться до ответа, а загрузка — не сниматься.
    await user.click(screen.getByRole("button", { name: "Загрузка..." }));
    act(() => container.querySelector("form")!.requestSubmit());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    answer(refused("credentials"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy()
    );
    expect(screen.getByRole("alert").textContent).toBe("Неверный email или пароль");

    // Отказ — не тупик: следующая отправка уходит. Завершившееся действие
    // формы React по штату очищает поля, поэтому пользователь вводит их
    // заново — как в браузере; change вместо type, чтобы сброс не
    // разъезжался с трекингом значений в jsdom.
    fireEvent.change(screen.getByLabelText("Электронная почта"), {
      target: { value: "ivan@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "secret123" } });
    await user.click(screen.getByRole("button", { name: "Войти" }));
    expect(signIn).toHaveBeenCalledTimes(2);
    answer(SIGNED_IN);
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/profile");
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy();
    });
  });
});

describe("LoginForm: поля после сбоя (#204)", () => {
  beforeEach(() => {
    signIn.mockReset();
    getSession.mockReset();
    push.mockReset();
    searchParams = new URLSearchParams();
  });

  it("сбой — почту сохраняем, пароль просим ввести заново, повтор проходит", async () => {
    // Сетевой сбой: signIn отклонён, форма остаётся открытой с сообщением.
    signIn.mockRejectedValue(new TypeError("Failed to fetch"));
    const { container } = render(<LoginForm google={false} />);
    await fillAndSubmit();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));

    // Завершённое действие формы React по штату зовёт form.reset(): неуправляемые
    // поля стираются. Почта — управляемая, остаётся; пароль — нет, и о его
    // повторном вводе говорим прямо.
    const email = screen.getByLabelText("Электронная почта") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    expect(email.value).toBe("ivan@example.com");
    expect(password.value).toBe("");
    expect(screen.getByText(/пароль.*заново/i)).toBeTruthy();

    // Повтор не должен упираться в пустую почту: вводим только пароль заново —
    // change вместо type, чтобы reset не разъезжался с трекингом значений в jsdom.
    fireEvent.change(password, { target: { value: "secret123" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Войти", disabled: false })).toBeTruthy()
    );
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(container).toBeTruthy();
  });
});
