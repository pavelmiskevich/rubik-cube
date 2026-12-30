/**
 * @jest-environment jsdom
 */

/*
  Машина состояний таймера — глазами человека: клавиатура и касание, и что
  уходит в saveSolve. Сам компонент не трогается; время подменяется через
  performance.now, чтобы замер был точным числом, а не «сколько успело пройти».
*/

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SmartTimer from "./SmartTimer";
import { saveSolve } from "@/actions/timer";

// Серверное действие тянет за собой auth и Prisma; здесь важен только вызов.
jest.mock("@/actions/timer", () => ({ saveSolve: jest.fn() }));

/*
  jsdom не знает PointerEvent, и fireEvent делает событие без pointerId —
  а тесту перекрытия касаний (#202) важно различать пальцы. Минимальный
  конструктор поверх MouseEvent возвращает настоящую семантику идентификатора.
*/
if (typeof window !== "undefined" && !window.PointerEvent) {
  class JsdomPointerEvent extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  window.PointerEvent = JsdomPointerEvent as unknown as typeof PointerEvent;
}

const saveSolveMock = jest.mocked(saveSolve);

let now = 0;

beforeEach(() => {
  now = 1000;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  saveSolveMock.mockReset();
  saveSolveMock.mockResolvedValue({ success: true, id: "solve-1" });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const timer = () => screen.getByTestId("timer");
const state = () => timer().getAttribute("data-state");
/*
  Бегущее время пишется в DOM напрямую через innerText. jsdom innerText не
  реализует, и присваивание остаётся обычным свойством узла — его и читаем:
  это ровно то, что компонент показал бы на экране.
*/
const shown = () => (screen.getByTestId("timer-display") as HTMLElement).innerText;

/** Отдать микрозадачи: результат saveSolve приходит промисом. */
const flush = () => act(async () => {});

describe("SmartTimer: клавиатура", () => {
  it("удержание пробела — готов, отпускание — старт, любая клавиша — стоп", async () => {
    const user = userEvent.setup();
    const onStateChange = jest.fn();
    render(<SmartTimer onStateChange={onStateChange} />);

    expect(state()).toBe("IDLE");

    await user.keyboard("[Space>]");
    expect(state()).toBe("READY");

    await user.keyboard("[/Space]");
    expect(state()).toBe("RUNNING");

    now += 12_345;
    await user.keyboard("[KeyA>]");
    expect(state()).toBe("STOPPED");
    expect(shown()).toBe("12.34");

    await user.keyboard("[/KeyA]");
    expect(state()).toBe("IDLE");

    expect(onStateChange.mock.calls.map(([next]) => next)).toEqual([
      "READY",
      "RUNNING",
      "STOPPED",
      "IDLE",
    ]);
  });

  it("не взводится другой клавишей", async () => {
    const user = userEvent.setup();
    render(<SmartTimer />);

    await user.keyboard("[Enter>]");
    expect(state()).toBe("IDLE");
  });

  /*
    Пробел — штатный способ нажать кнопку. Пока обработчик таймера висит на
    окне и слушает все клавиши, пробел на сфокусированной кнопке ещё и взводит
    замер (#129). Кнопка «Новый скрамбл», переключатель темы, «Выйти» — всё,
    до чего дотянулся фокус, должно оставаться только кнопкой.
  */
  it("пробел на кнопке не взводит таймер и нажимает саму кнопку", async () => {
    const pressed = jest.fn();
    render(
      <>
        <SmartTimer />
        <button type="button" onClick={pressed}>
          Новый скрамбл
        </button>
      </>
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Новый скрамбл" }));
    expect(pressed).toHaveBeenCalledTimes(1);

    await user.keyboard("[Space>]");
    expect(state()).toBe("IDLE");
    await user.keyboard("[/Space]");
    expect(state()).toBe("IDLE");
    // Пробел принадлежит кнопке: она нажата, а таймер не при чём.
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it("пробел на ссылке не взводит таймер", async () => {
    render(
      <>
        <SmartTimer />
        {/* Голый <a> — стенд для любого фокусируемого <Link>; в jsdom нет
            роутера Next, а важен сам элемент a[href] под пробелом. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/learn">К курсу</a>
      </>
    );

    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "К курсу" }));

    await user.keyboard("[Space>][/Space]");
    expect(state()).toBe("IDLE");
  });

  it("пробел на кнопке не трогает идущий и остановленный замер", async () => {
    render(
      <>
        <SmartTimer />
        <button type="button">Выйти</button>
      </>
    );

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    /*
      Фокус на кнопке без клавиш — так он и появляется в жизни: кликом.
      Tab для фокуса здесь не годится: он сам клавиша, а идущий замер любая
      клавиша останавливает — это правило машины состояний, не дефект.
    */
    const button = screen.getByRole("button", { name: "Выйти" });
    button.focus();

    const user = userEvent.setup();
    await user.keyboard("[Space>][/Space]");
    // Идущий замер не остановлен чужим пробелом.
    expect(state()).toBe("RUNNING");

    // Остановим сами: клавиша вне кнопки (как если фокус был на странице).
    now += 4_000;
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(state()).toBe("STOPPED");

    // Пробел на кнопке не гасит остановленный результат: отпускание,
    // которое обычно возвращает STOPPED в IDLE, здесь тоже чужое.
    await user.keyboard("[Space>]");
    await user.keyboard("[/Space]");
    expect(state()).toBe("STOPPED");
  });

  it("автоповтор зажатого пробела не взводит таймер заново", async () => {
    const user = userEvent.setup();
    render(<SmartTimer />);

    await user.keyboard("[Space>][/Space]");
    now += 5000;
    // Остановили пробелом и держат его; другая клавиша возвращает таймер в покой.
    await user.keyboard("[Space>]");
    await user.keyboard("[KeyA>][/KeyA]");
    expect(state()).toBe("IDLE");

    // Автоповтор всё ещё зажатого пробела — не новое нажатие.
    fireEvent.keyDown(window, { code: "Space", key: " ", repeat: true });
    expect(state()).toBe("IDLE");
  });
});

describe("SmartTimer: касание", () => {
  it("касание — готов, отпускание — старт, касание — стоп, отпускание — покой", () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer());
    expect(state()).toBe("READY");
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    now += 8_000;
    fireEvent.pointerDown(timer());
    expect(state()).toBe("STOPPED");
    expect(onSolve).toHaveBeenCalledWith(8000, 1);

    fireEvent.pointerUp(timer());
    expect(state()).toBe("IDLE");
  });

  it("палец, съехавший с таймера, снимает готовность, а не запускает замер", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer());
    expect(state()).toBe("READY");

    fireEvent.pointerLeave(timer());
    expect(state()).toBe("IDLE");
    expect(saveSolveMock).not.toHaveBeenCalled();
  });

  it("первый старт после отпускания за таймером идёт в RUNNING, а не в IDLE (#196)", () => {
    const onStateChange = jest.fn();
    render(<SmartTimer onStateChange={onStateChange} />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    now += 12_000;
    fireEvent.pointerDown(timer());
    expect(state()).toBe("STOPPED");

    // Зажатой кнопкой увели курсор за пределы таймера и отпустили там:
    // отпускание до таймера не доходит, и он остаётся остановленным.
    fireEvent.pointerLeave(timer());
    fireEvent.pointerUp(document.body);
    expect(state()).toBe("STOPPED");

    // Возвращаемся и жмём обычным полным нажатием — человек уже начал
    // собирать куб, и отсчёт должен пойти, а не просто погасить результат.
    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    expect(onStateChange.mock.calls.map(([next]) => next)).toEqual([
      "READY",
      "RUNNING",
      "STOPPED",
      "READY",
      "RUNNING",
    ]);
  });

  it("результат, остановленный с отпусканием за таймером, сохраняется ровно один раз (#196)", async () => {
    const onSolve = jest.fn();
    const onSaved = jest.fn();
    render(<SmartTimer onSolve={onSolve} onSaved={onSaved} />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    now += 12_000;
    fireEvent.pointerDown(timer());
    fireEvent.pointerLeave(timer());
    fireEvent.pointerUp(document.body);
    await flush();

    expect(onSolve.mock.calls).toEqual([[12000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
    expect(saveSolveMock).toHaveBeenCalledWith(12000, "", undefined);

    // Первый старт после отпущенного снаружи ничего не пересохраняет.
    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
    expect(onSolve).toHaveBeenCalledTimes(1);

    // Следующая сборка уходит в базу следующим замером.
    now += 6_000;
    fireEvent.pointerDown(timer());
    await flush();
    expect(onSolve.mock.calls).toEqual([
      [12000, 1],
      [6000, 2],
    ]);
    expect(saveSolveMock).toHaveBeenCalledTimes(2);
    expect(onSaved.mock.calls).toEqual([
      [1, "solve-1"],
      [2, "solve-1"],
    ]);
  });

  /*
    #202: остановка двумя пальцами с перекрытием касаний. Второе касание,
    пока первое ещё на экране, — не новая попытка: иначе второй палец
    взводит таймер, отпускание первого запускает отсчёт, а второе — пишет
    в базу лишнюю сборку, которой человек не собирал.
  */
  it("перекрытие касаний при остановке: второй палец не взводит, первый отпускание не стартует (#202)", async () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    fireEvent.pointerUp(timer(), { pointerId: 1 });
    expect(state()).toBe("RUNNING");

    now += 12_000;
    // Первый палец останавливает; второй ложится на экран, пока тот держат.
    fireEvent.pointerDown(timer(), { pointerId: 2 });
    expect(state()).toBe("STOPPED");
    fireEvent.pointerDown(timer(), { pointerId: 3 });
    expect(state()).toBe("STOPPED");

    // Отпускают по очереди — пока хоть один палец на таймере, он ждёт.
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("STOPPED");
    fireEvent.pointerUp(timer(), { pointerId: 3 });
    expect(state()).toBe("IDLE");

    await flush();
    expect(onSolve.mock.calls).toEqual([[12000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
  });

  it("обратный порядок отпускания пальцев тоже даёт один результат и покой (#202)", async () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    fireEvent.pointerUp(timer(), { pointerId: 1 });
    now += 12_000;

    fireEvent.pointerDown(timer(), { pointerId: 2 });
    expect(state()).toBe("STOPPED");
    fireEvent.pointerDown(timer(), { pointerId: 3 });
    expect(state()).toBe("STOPPED");

    // Теперь раньше ушёл палец, лежавший сверху.
    fireEvent.pointerUp(timer(), { pointerId: 3 });
    expect(state()).toBe("STOPPED");
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("IDLE");

    await flush();
    expect(onSolve.mock.calls).toEqual([[12000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
  });

  it("после остановки двумя пальцами обычный старт одним работает (#202)", async () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    fireEvent.pointerUp(timer(), { pointerId: 1 });
    now += 12_000;
    fireEvent.pointerDown(timer(), { pointerId: 2 });
    fireEvent.pointerDown(timer(), { pointerId: 3 });
    fireEvent.pointerUp(timer(), { pointerId: 3 });
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("IDLE");

    // Следующая попытка — обычным полным нажатием одним пальцем.
    fireEvent.pointerDown(timer(), { pointerId: 4 });
    expect(state()).toBe("READY");
    fireEvent.pointerUp(timer(), { pointerId: 4 });
    expect(state()).toBe("RUNNING");

    now += 9_000;
    fireEvent.pointerDown(timer(), { pointerId: 5 });
    expect(state()).toBe("STOPPED");
    fireEvent.pointerUp(timer(), { pointerId: 5 });
    expect(state()).toBe("IDLE");

    await flush();
    expect(onSolve.mock.calls).toEqual([
      [12000, 1],
      [9000, 2],
    ]);
    expect(saveSolveMock).toHaveBeenCalledTimes(2);
  });

  /*
    Утечка pointerId: браузер не присылает pointerup после blur/contextmenu,
    поэтому указатель оттуда остаётся в pressedRef и блокирует каждый
    следующий тап (у тача pointerId каждый раз новый).
  */
  it("после blur обычный тап снова работает: утечка pointerId не блокирует старт", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    expect(state()).toBe("READY");
    fireEvent.blur(window);

    fireEvent.pointerDown(timer(), { pointerId: 2 });
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("RUNNING");
  });

  it("после contextmenu обычный тап снова работает: утечка pointerId не блокирует старт", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    expect(state()).toBe("READY");
    fireEvent.contextMenu(window);

    fireEvent.pointerDown(timer(), { pointerId: 2 });
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("RUNNING");
  });

  it("pointercancel снимает указатель: следующий тап работает", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer(), { pointerId: 1 });
    expect(state()).toBe("READY");
    fireEvent.pointerCancel(window, { pointerId: 1 });

    fireEvent.pointerDown(timer(), { pointerId: 2 });
    fireEvent.pointerUp(timer(), { pointerId: 2 });
    expect(state()).toBe("RUNNING");
  });

  it("не-основная кнопка мыши не участвует в касаниях и не занимает pressedRef", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer(), { pointerId: 9, button: 2 });
    expect(state()).toBe("IDLE");

    fireEvent.pointerDown(timer(), { pointerId: 10, button: 0 });
    expect(state()).toBe("READY");
    fireEvent.pointerUp(timer(), { pointerId: 10, button: 0 });
    expect(state()).toBe("RUNNING");
  });

  /*
    Мышиный аккорд: ЛКМ взводит, ПКМ нажата поверх, ЛКМ отпущена при зажатой
    ПКМ — pointerup за это не приходит; единственный pointerup аккорда уходит
    с button=2 при отпускании ПКМ. Отпускание обязано сработать и по нему:
    иначе переход READY→RUNNING теряется и таймер остаётся взведённым.
  */
  it("аккорд ЛКМ+ПКМ: отпускание с button=2 всё равно завершает взвод в старт", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer(), { pointerId: 1, button: 0 });
    expect(state()).toBe("READY");
    fireEvent.pointerDown(timer(), { pointerId: 1, button: 2 });
    expect(state()).toBe("READY");
    fireEvent.pointerUp(timer(), { pointerId: 1, button: 2 });
    expect(state()).toBe("RUNNING");
  });

  it("тап останавливает RUNNING, даже когда другой палец ещё удерживается (#202)", async () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    // Палец на таймере взводит его; старт даёт пробел, пока палец держат.
    fireEvent.pointerDown(timer(), { pointerId: 1 });
    fireEvent.keyDown(window, { code: "Space", key: " " });
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(state()).toBe("RUNNING");

    now += 7_000;
    // Второй палец касается таймера, пока первый ещё на экране.
    fireEvent.pointerDown(timer(), { pointerId: 2 });
    expect(state()).toBe("STOPPED");

    await flush();
    expect(onSolve.mock.calls).toEqual([[7000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
  });

  it("уход курсора при подготовке к старту отменяет старт и после отпускания снаружи (#196)", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    now += 5_000;
    fireEvent.pointerDown(timer());
    fireEvent.pointerLeave(timer());
    fireEvent.pointerUp(document.body);
    expect(state()).toBe("STOPPED");

    // Нажимаем снова, передумали и увели курсор до отпускания: старт
    // отменяется, новой сборки не появляется.
    saveSolveMock.mockClear();
    fireEvent.pointerDown(timer());
    expect(state()).toBe("READY");
    fireEvent.pointerLeave(timer());
    expect(state()).toBe("IDLE");
    fireEvent.pointerUp(document.body);
    expect(state()).toBe("IDLE");
    expect(saveSolveMock).not.toHaveBeenCalled();
  });
});

/** Полный цикл пробелом: взвести, отпустить, через `ms` остановить. */
async function solveWithSpace(user: ReturnType<typeof userEvent.setup>, ms: number) {
  await user.keyboard("[Space>][/Space]");
  now += ms;
  await user.keyboard("[Space>]");
  await user.keyboard("[/Space]");
}

describe("SmartTimer: сохранение", () => {
  it("сохраняет время со скрамблом и уроком", async () => {
    const user = userEvent.setup();
    render(<SmartTimer scramble="R U R' U'" lessonSlug="pairs" />);

    await solveWithSpace(user, 9_876.4);
    await flush();

    expect(saveSolveMock).toHaveBeenCalledTimes(1);
    // 9f1: записанный результат — усечённый до сотых (9.87), а не округлённый.
    expect(saveSolveMock).toHaveBeenCalledWith(9_870, "R U R' U'", "pairs");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("экран, история и средние видят одно время: 10 009,8 мс — это 10.00 (#179)", async () => {
    // Math.round отдавал в историю 10_010, пока экран всё ещё показывал 10.00.
    const user = userEvent.setup();
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    await solveWithSpace(user, 10_009.8);
    await flush();

    expect(shown()).toBe("10.00");
    expect(onSolve.mock.calls).toEqual([[10_000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledWith(10_000, "", undefined);
  });

  it("сборка от десяти минут записывается в секундах (9f2)", async () => {
    const user = userEvent.setup();
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    await solveWithSpace(user, 612_345.9);
    await flush();

    expect(shown()).toBe("10:12");
    expect(onSolve.mock.calls).toEqual([[612_000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledWith(612_000, "", undefined);
  });

  it("сообщает идентификатор записанной сборки вместе с номером её замера (#122)", async () => {
    // Ответ на первый замер приходит позже, чем на второй: связь держит номер
    // замера, а не порядок ответов.
    let answerFirst: (value: { success: true; id: string }) => void = () => {};
    saveSolveMock
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ success: true, id: "второй" });
    const user = userEvent.setup();
    const onSolve = jest.fn();
    const onSaved = jest.fn();
    render(<SmartTimer onSolve={onSolve} onSaved={onSaved} />);

    await solveWithSpace(user, 5_000);
    await solveWithSpace(user, 6_000);
    await flush();
    answerFirst({ success: true, id: "первый" });
    await flush();

    expect(onSolve.mock.calls).toEqual([
      [5000, 1],
      [6000, 2],
    ]);
    expect(onSaved.mock.calls).toEqual([
      [2, "второй"],
      [1, "первый"],
    ]);
  });

  it("отказ и обрыв сети сообщают о неудаче, а не идентификатор", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    saveSolveMock
      .mockResolvedValueOnce({ success: false, error: "Не удалось сохранить результат" })
      .mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    const onSaved = jest.fn();
    const onSaveFailed = jest.fn();
    render(<SmartTimer onSaved={onSaved} onSaveFailed={onSaveFailed} />);

    await solveWithSpace(user, 5_000);
    await flush();
    await solveWithSpace(user, 6_000);
    await flush();

    expect(onSaved).not.toHaveBeenCalled();
    expect(onSaveFailed.mock.calls).toEqual([[1], [2]]);
  });

  it("у анонима ничего не пишет, но живые средние получают время", async () => {
    const user = userEvent.setup();
    const onSolve = jest.fn();
    render(<SmartTimer canSave={false} onSolve={onSolve} />);

    expect(
      screen.getByText("Результаты сохраняются только для вошедших пользователей.")
    ).toBeTruthy();

    await solveWithSpace(user, 4_000);
    await flush();

    expect(onSolve).toHaveBeenCalledWith(4000, 1);
    expect(saveSolveMock).not.toHaveBeenCalled();
  });

  it("показывает отказ сервера и убирает его при следующем взводе", async () => {
    saveSolveMock.mockResolvedValue({ success: false, error: "Войдите, чтобы сохранять результаты" });
    const user = userEvent.setup();
    render(<SmartTimer />);

    await solveWithSpace(user, 3_000);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Не записана сборка №1: Войдите, чтобы сохранять результаты"
    );

    await user.keyboard("[Space>]");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("показывает сбой сети, а не молчит", async () => {
    saveSolveMock.mockRejectedValue(new Error("offline"));
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<SmartTimer />);

    await solveWithSpace(user, 3_000);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Не записана сборка №1: Не удалось сохранить результат"
    );
    expect(consoleError).toHaveBeenCalled();
  });
});

/*
  Мёртвые зоны и зависания управления (#222). Во время замера обвязка гаснет,
  и подсказка обещает остановку тапом в любой точке экрана — но обработчик
  висел только на контейнере таймера. А разрядить взведённый READY могли не
  все способы: правый клик, системный жест (pointercancel), потеря фокуса
  окна и пробел с модификатором оставляли зелёные 0.00, из которых следующее
  касание запускало замер, которого человек не начинал.
*/

describe("SmartTimer: остановка тапом в любой точке окна (#222)", () => {
  it("тап вне контейнера останавливает бегущий замер", () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    now += 7_000;
    fireEvent.pointerDown(document.body);
    expect(state()).toBe("STOPPED");
    expect(onSolve).toHaveBeenCalledWith(7000, 1);

    // Отпускание тоже снаружи — результат остаётся на экране (#196).
    fireEvent.pointerUp(document.body);
    expect(state()).toBe("STOPPED");
  });

  it("касание самого таймера останавливает без двойного замера", () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    // #179 отсекает касания короче сотой секунды — даём реальную длительность.
    now += 1_000;
    fireEvent.pointerDown(timer());
    expect(state()).toBe("STOPPED");
    expect(onSolve).toHaveBeenCalledTimes(1);
  });

  it("тап вне таймера в покое ничего не взводит и не пишет", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    expect(state()).toBe("IDLE");
    expect(saveSolveMock).not.toHaveBeenCalled();
  });

  it("тап снаружи и перекрывающийся тап внутри таймера дают одну сборку (#202 + #222)", () => {
    const pointer = (target: Element, type: "pointerdown" | "pointerup", pointerId: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { button: 0, pointerId, isPrimary: true });
      fireEvent(target, event);
    };

    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    pointer(timer(), "pointerdown", 1);
    pointer(timer(), "pointerup", 1);
    expect(state()).toBe("RUNNING");

    now += 4_000;
    pointer(document.body, "pointerdown", 1);
    expect(state()).toBe("STOPPED");

    // Второй палец ложится внутрь таймера, пока первый ещё не отпущен.
    pointer(timer(), "pointerdown", 2);
    expect(state()).toBe("STOPPED");

    pointer(document.body, "pointerup", 1);
    pointer(timer(), "pointerup", 2);
    expect(state()).toBe("IDLE");
    expect(onSolve).toHaveBeenCalledTimes(1);
    expect(onSolve).toHaveBeenCalledWith(4000, 1);
  });
});

describe("SmartTimer: READY не зависает (#222)", () => {
  /*
    Подставить правую кнопку через fireEvent.pointerDown(el, {button: 2})
    нельзя: jsdom-PointerEvent не имеет button в init, и до React доходит
    null. Обычное событие с property button — то, что React и читает.
  */
  const pointerDownWithButton = (target: Element, button: number) => {
    const event = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.assign(event, { button, pointerId: 1, isPrimary: true });
    fireEvent(target, event);
  };

  it("правый клик не взводит таймер", () => {
    render(<SmartTimer />);

    pointerDownWithButton(timer(), 2);
    expect(state()).toBe("IDLE");
  });

  it("правый клик останавливает бегущий замер — обещание «любая кнопка»", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    pointerDownWithButton(timer(), 2);
    expect(state()).toBe("STOPPED");
  });

  it("pointercancel снимает готовность и не запускает замер", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer());
    expect(state()).toBe("READY");

    fireEvent.pointerCancel(timer());
    expect(state()).toBe("IDLE");

    fireEvent.pointerUp(timer());
    expect(state()).toBe("IDLE");
    expect(saveSolveMock).not.toHaveBeenCalled();
  });

  it("потеря фокуса окна снимает готовность", () => {
    render(<SmartTimer />);

    fireEvent.pointerDown(timer());
    expect(state()).toBe("READY");

    fireEvent.blur(window);
    expect(state()).toBe("IDLE");
  });

  it("пробел, отпущенный после потери фокуса, не запускает замер", async () => {
    const user = userEvent.setup();
    render(<SmartTimer />);

    await user.keyboard("[Space>]");
    expect(state()).toBe("READY");

    fireEvent.blur(window);
    await user.keyboard("[/Space]");
    expect(state()).toBe("IDLE");
    expect(saveSolveMock).not.toHaveBeenCalled();
  });

  it("в покое пробел с модификатором остаётся доступен браузеру", () => {
    render(<SmartTimer />);

    for (const modifier of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      const event = new KeyboardEvent("keydown", { code: "Space", key: " ", cancelable: true, ...modifier });
      fireEvent(window, event);
      expect(event.defaultPrevented).toBe(false);
      expect(state()).toBe("IDLE");
      fireEvent.keyUp(window, { code: "Space", key: " ", ...modifier });
      expect(state()).toBe("IDLE");
    }
    expect(saveSolveMock).not.toHaveBeenCalled();
  });
});

/*
  #207: задержка ответа сохранения развязывает отказ с попыткой. Сообщение
  обязано называть свой замер — и не исчезать от чужого успеха.
*/
describe("SmartTimer: отказ привязан к попытке (#207)", () => {
  it("поздний отказ первой при успехе второй называет первую, а не текущую", async () => {
    let failFirst: (value: { success: false; error: string }) => void = () => {};
    saveSolveMock
      .mockImplementationOnce(() => new Promise((resolve) => (failFirst = resolve)))
      .mockResolvedValueOnce({ success: true, id: "вторая" });
    const user = userEvent.setup();
    const onSaveFailed = jest.fn();
    render(<SmartTimer onSaveFailed={onSaveFailed} />);

    await solveWithSpace(user, 5_000); // A — ответ задержан
    await solveWithSpace(user, 6_000); // Б — записалась
    await flush();
    // Пока ответ A в пути, под результатом Б висит пустота, а не чужая ошибка.
    expect(screen.queryByRole("alert")).toBeNull();

    failFirst({ success: false, error: "Сервер недоступен" });
    await flush();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Не записана сборка №1: Сервер недоступен"
    );
    expect(onSaveFailed.mock.calls).toEqual([[1]]);
  });

  it("поздний успех первой не скрывает отказ второй", async () => {
    let answerFirst: (value: { success: true; id: string }) => void = () => {};
    saveSolveMock
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ success: false, error: "Сервер недоступен" });
    const user = userEvent.setup();
    render(<SmartTimer />);

    await solveWithSpace(user, 5_000); // A — ответ задержан
    await solveWithSpace(user, 6_000); // Б — отказ
    await flush();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Не записана сборка №2: Сервер недоступен"
    );

    answerFirst({ success: true, id: "первая" });
    await flush();

    // Ответ первой не касается чужой ошибки: сообщение второй остаётся.
    expect(screen.getByRole("alert").textContent).toBe(
      "Не записана сборка №2: Сервер недоступен"
    );
  });
});

/*
  #179: saveSolve отклоняет recorded <= 0 как «случайное касание, а не
  результат», но локальная история жила без этой проверки: касание короче
  сотой добавляло фиктивную 0.00 в живые Ao5/Ao12 и красило сохранение.
*/
describe("SmartTimer: касание короче сотой — не сборка (#179)", () => {
  it("замер < 10 мс остаётся на экране как 0.00, но не уходит в историю и в базу", async () => {
    const onSolve = jest.fn();
    render(<SmartTimer onSolve={onSolve} />);

    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    expect(state()).toBe("RUNNING");

    now += 4.5; // случайное двойное нажатие: меньше сотой
    fireEvent.pointerDown(timer());
    // Показ и переход в STOPPED сохраняются — человек видел этот экран.
    expect(state()).toBe("STOPPED");
    expect(shown()).toBe("0.00");

    fireEvent.pointerUp(timer());
    await flush();

    expect(onSolve).not.toHaveBeenCalled();
    expect(saveSolveMock).not.toHaveBeenCalled();

    // Номер замера не потрачен: следующая настоящая сборка идёт первой.
    fireEvent.pointerDown(timer());
    fireEvent.pointerUp(timer());
    now += 5_000;
    fireEvent.pointerDown(timer());
    await flush();

    expect(onSolve.mock.calls).toEqual([[5000, 1]]);
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
    expect(saveSolveMock).toHaveBeenCalledWith(5000, "", undefined);
  });
});
