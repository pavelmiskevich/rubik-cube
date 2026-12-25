/**
 * @jest-environment jsdom
 */

/*
  Действие регистрации может не ответить: соединение сброшено, сайт
  кратковременно недоступен. Исключение из действия не должно оставлять форму
  с залипшей кнопкой «Загрузка...» (#137). В отличие от входа, registerUser
  сам никогда не бросает и не перенаправляет — на вход страница уходит сама
  через router.push, а в jsdom навигации нет, поэтому проверяем сам вызов.
*/

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const registerUser = jest.fn();
const push = jest.fn();

jest.mock("@/actions/auth", () => ({
  registerUser: (...args: unknown[]) => registerUser(...args),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: (...args: unknown[]) => push(...args) }),
}));
// Модуль создаёт TextEncoder при загрузке, а в jsdom его нет; форме нужны
// только эти константы.
jest.mock("@/lib/credentialLimits", () => ({
  EMAIL_MAX_LENGTH: 254,
  NAME_MAX_LENGTH: 64,
  PASSWORD_MAX_BYTES: 72,
  PASSWORD_MIN_LENGTH: 8,
}));

import RegisterPage from "./page";

const NETWORK_ERROR = "Не получилось связаться с сайтом, попробуйте ещё раз";

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Имя"), "Алина");
  await user.type(screen.getByLabelText("Электронная почта"), "a@b.by");
  await user.type(screen.getByLabelText("Пароль"), "secret123");
  await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
}

describe("Register: действие регистрации не ответило (#137)", () => {
  beforeEach(() => {
    registerUser.mockReset();
    push.mockClear();
  });

  it("соединение сброшено — русское сообщение и кнопка снова активна", async () => {
    registerUser.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RegisterPage />);
    await fillAndSubmit();

    // Кнопка гаснет по useFormStatus и возвращается на коммите позже алерта —
    // оба ожидания в одном waitFor, иначе между ними гоночная щель.
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR);
      expect(screen.getByRole("button", { name: "Зарегистрироваться", disabled: false })).toBeTruthy();
    });
    expect(push).not.toHaveBeenCalled();
  });

  it("успешная регистрация по-прежнему ведёт на вход", async () => {
    registerUser.mockResolvedValue({ success: true });
    render(<RegisterPage />);
    await fillAndSubmit();

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?registered=true"));
  });
});

/*
  #203: пока ответ не пришёл, форма обязана показывать загрузку и допускать
  ровно одну отправку. Загрузка, включаемая внутри самого действия, при
  задержанном ответе не успевает дойти до кнопки: второй клик или Enter шлют
  повторную регистрацию и расходуют лимитную попытку.
*/
describe("Register: отправка пока ждёт ответ (#203)", () => {
  beforeEach(() => {
    registerUser.mockReset();
    push.mockClear();
  });

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("Имя"), "Алина");
    await user.type(screen.getByLabelText("Электронная почта"), "a@b.by");
    await user.type(screen.getByLabelText("Пароль"), "secret123");
  }

  it("ответ задержан — загрузка и одна отправка, перенаправление после ответа", async () => {
    let answer: (value?: { success?: boolean }) => void = () => {};
    registerUser.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    const { container } = render(<RegisterPage />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    expect(registerUser).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    // Повторный щелчок и Enter (он зовёт requestSubmit) во время ожидания
    // обязаны игнорироваться до ответа, а загрузка — не сниматься.
    await user.click(screen.getByRole("button", { name: "Загрузка..." }));
    act(() => container.querySelector("form")!.requestSubmit());
    expect(registerUser).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Загрузка...", disabled: true })).toBeTruthy();

    answer({ success: true });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?registered=true"));
    expect(registerUser).toHaveBeenCalledTimes(1);
  });

  it("отпуск после отказа: новая отправка проходит", async () => {
    registerUser
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ success: true });
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));

    // Завершившееся действие формы React по штату очищает поля — вводим
    // заново; change вместо type, чтобы сброс не разъезжался с трекингом
    // значений в jsdom. Новая отправка проходит.
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "Алина" } });
    fireEvent.change(screen.getByLabelText("Электронная почта"), { target: { value: "a@b.by" } });
    fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "secret123" } });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Зарегистрироваться", disabled: false }),
      ).toBeTruthy(),
    );
    await user.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?registered=true"));
    expect(registerUser).toHaveBeenCalledTimes(2);
  });
});

describe("Register: поля после сбоя (#204)", () => {
  beforeEach(() => {
    registerUser.mockReset();
    push.mockClear();
  });

  it("сбой — имя и почту сохраняем, пароль просим ввести заново, повтор проходит", async () => {
    registerUser.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RegisterPage />);
    await fillAndSubmit();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR));

    // Завершённое действие формы очищает неуправляемые поля. Имя и почта —
    // управляемые, остаются; пароль — нет, и о его повторном вводе говорим.
    const name = screen.getByLabelText("Имя") as HTMLInputElement;
    const email = screen.getByLabelText("Электронная почта") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    expect(name.value).toBe("Алина");
    expect(email.value).toBe("a@b.by");
    expect(password.value).toBe("");
    expect(screen.getByText(/пароль.*заново/i)).toBeTruthy();

    // Вводим только пароль заново — повтор не должен упираться в пустое имя/почту.
    fireEvent.change(password, { target: { value: "secret123" } });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Зарегистрироваться", disabled: false }),
      ).toBeTruthy(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Зарегистрироваться" }));
    await waitFor(() => expect(registerUser).toHaveBeenCalledTimes(2));
  });
});
