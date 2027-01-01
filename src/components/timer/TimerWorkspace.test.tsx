/**
 * @jest-environment jsdom
 */

/*
  Пункт 9 TECHDEBT: сборка записывается со скрамблом, который был на экране,
  пока её собирали, а не с тем, что выдан следом.

  Проверяется на рабочем экране целиком, потому что свойство живёт на стыке:
  остановка таймера просит у экрана новый скрамбл, и тот приходит раньше, чем
  кто-нибудь успеет прочитать старый асинхронно. Держится это только на том,
  что stopTimer читает scrambleRef и lessonSlugRef синхронно, — тест ломается,
  если сохранение уедет в эффект, в промис или за перерисовку.
*/

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TimerWorkspace from "./TimerWorkspace";
import { deleteSolve, saveSolve, setSolvePenalty } from "@/actions/timer";
import * as useScrambleModule from "./useScramble";

jest.mock("@/actions/timer", () => ({
  saveSolve: jest.fn(),
  setSolvePenalty: jest.fn(),
  deleteSolve: jest.fn(),
}));

/*
  Хук скрамблов подменён: фоновый поток под Jest не грузится (import.meta),
  как в SolveWorkspace.test.tsx. Поведение — как у настоящего: «скрамбл-N»
  при монтировании, +1 на смену refreshToken и на regenerate(). Счётчик
  выдач и режим ожидания (pending — скрамбла ещё нет) фабрика держит у себя
  и отдаёт тестам через сервисные поля.
*/
jest.mock("./useScramble", () => {
  const React = jest.requireActual("react");
  let issued = 0;
  let mode: "ready" | "pending" = "ready";
  return {
    __reset: () => {
      issued = 0;
      mode = "ready";
    },
    __setMode: (next: "ready" | "pending") => {
      mode = next;
    },
    __issued: () => issued,
    // Хуки всегда в одном порядке: режим pending меняет только ответ,
    // а не последовательность хуков.
    useScramble: (refreshToken: number) => {
      const [n, setN] = React.useState(() => ++issued);
      const lastRefresh = React.useRef(refreshToken);
      React.useEffect(() => {
        if (lastRefresh.current !== refreshToken) {
          lastRefresh.current = refreshToken;
          setN(() => ++issued);
        }
      }, [refreshToken]);
      const regenerate = React.useCallback(() => setN(() => ++issued), []);
      if (mode === "pending") return { scramble: "", failed: false, regenerate };
      return { scramble: `скрамбл-${n}`, failed: false, regenerate };
    },
  };
});

const mockScramble = useScrambleModule as unknown as {
  __reset(): void;
  __setMode(mode: "ready" | "pending"): void;
  __issued(): number;
};

const saveSolveMock = jest.mocked(saveSolve);
const setSolvePenaltyMock = jest.mocked(setSolvePenalty);
const deleteSolveMock = jest.mocked(deleteSolve);

let now = 0;

beforeEach(() => {
  now = 1000;
  jest.spyOn(performance, "now").mockImplementation(() => now);

  mockScramble.__reset();

  saveSolveMock.mockReset();
  saveSolveMock.mockResolvedValue({ success: true, id: "solve-1" });
  setSolvePenaltyMock.mockReset();
  setSolvePenaltyMock.mockResolvedValue({ success: true });
  deleteSolveMock.mockReset();
  deleteSolveMock.mockResolvedValue({ success: true });
});

afterEach(() => {
  jest.restoreAllMocks();
  delete document.documentElement.dataset.focus;
});

const scramble = () => screen.getByTestId("scramble").textContent;

async function solve(user: ReturnType<typeof userEvent.setup>, ms: number) {
  await user.keyboard("[Space>][/Space]");
  now += ms;
  await user.keyboard("[Space>]");
  await user.keyboard("[/Space]");
  await act(async () => {});
}

describe("TimerWorkspace: скрамбл и урок на момент сохранения", () => {
  it("пишет скрамбл, бывший на экране до смены, и урок", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave lessonSlug="pairs" />);

    expect(scramble()).toBe("скрамбл-1");

    await solve(user, 10_000);

    // Экран уже показывает следующий скрамбл…
    expect(scramble()).toBe("скрамбл-2");
    // …а сборка ушла с тем, что собирали.
    expect(saveSolveMock).toHaveBeenCalledTimes(1);
    expect(saveSolveMock).toHaveBeenLastCalledWith(10000, "скрамбл-1", "pairs");

    await solve(user, 11_000);

    expect(scramble()).toBe("скрамбл-3");
    expect(saveSolveMock).toHaveBeenCalledTimes(2);
    expect(saveSolveMock).toHaveBeenLastCalledWith(11000, "скрамбл-2", "pairs");
  });

  it("скрамбл, выданный кнопкой до старта, и есть тот, что сохраняется", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);

    await user.click(screen.getByTestId("new-scramble"));
    expect(scramble()).toBe("скрамбл-2");

    await solve(user, 7_000);

    expect(saveSolveMock).toHaveBeenLastCalledWith(7000, "скрамбл-2", undefined);
  });

  it("выдаёт ровно один новый скрамбл на сборку", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave={false} />);

    await solve(user, 5_000);

    expect(mockScramble.__issued()).toBe(2);
    expect(saveSolveMock).not.toHaveBeenCalled();
  });
});

/*
  Мышь не должна оставлять фокус на «Новом скрамбле» (#129, пункт 2 комментария
  владельца к #129): с фокусом на кнопке пробел принадлежит ей (forAnotherControl
  в SmartTimer), и сценарий «клик по «Новый скрамбл» → старт пробелом» ломается —
  клавиша не взводит замер, а генерирует следующий скрамбл. Тот же приём, что в
  LastSolveActions: mousedown без фокуса. С клавиатуры (Tab) кнопка обязана
  нажиматься пробелом как обычно.
*/
describe("TimerWorkspace: пробел после «Нового скрамбла» (#129)", () => {
  it("клик мышью по «Новый скрамбл» → пробел взводит таймер, а не регенерирует", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);

    await user.click(screen.getByTestId("new-scramble"));
    expect(scramble()).toBe("скрамбл-2");

    await user.keyboard("[Space>]");

    // Пробел достался странице: замер взведён, скрамбл не подменён.
    expect(screen.getByTestId("timer").getAttribute("data-state")).toBe("READY");
    expect(scramble()).toBe("скрамбл-2");

    await user.keyboard("[/Space]");

    // Отпускание — старт; «Новый скрамбл» в стороне.
    expect(screen.getByTestId("timer").getAttribute("data-state")).toBe("RUNNING");
    expect(scramble()).toBe("скрамбл-2");
  });

  it("Tab на «Новый скрамбл» → пробел меняет скрамбл, но не взводит таймер", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId("new-scramble"));

    await user.keyboard("[Space>][/Space]");

    expect(scramble()).toBe("скрамбл-2");
    expect(screen.getByTestId("timer").getAttribute("data-state")).toBe("IDLE");
    expect(document.documentElement.dataset.focus).toBe("off");
  });
});

describe("TimerWorkspace: средние и фокус", () => {
  it("считает Ao5 по истории вместе с новой сборкой", async () => {
    const user = userEvent.setup();
    const history = [10_000, 11_000, 12_000, 13_000].map((timeMs, index) => ({
      id: String(index),
      timeMs,
      createdAt: new Date(Date.now() - (4 - index) * 60_000),
    }));
    render(<TimerWorkspace canSave={false} initialSolves={history} />);

    expect(screen.getByTestId("ao5").textContent).toBe("-");

    await solve(user, 14_000);

    // Отбрасываются 10 и 14, среднее из 11, 12 и 13.
    expect(screen.getByTestId("ao5").textContent).toBe("12.00");
    expect(screen.getByTestId("solve-list").children).toHaveLength(5);
    // Новая сборка — сверху и подписана сегодняшним днём.
    expect(screen.getByTestId("solve-list").children[0].textContent).toMatch(/^сегодня, /);
  });

  it("гасит обвязку на время замера", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave={false} />);

    expect(document.documentElement.dataset.focus).toBe("off");

    await user.keyboard("[Space>][/Space]");
    expect(document.documentElement.dataset.focus).toBe("on");

    now += 1000;
    await user.keyboard("[Space>]");
    expect(document.documentElement.dataset.focus).toBe("off");
  });
});

describe("TimerWorkspace: правка последней сборки (#122)", () => {
  const panel = () => within(screen.getByTestId("last-solve"));
  const button = (name: string) => panel().getByRole<HTMLButtonElement>("button", { name });
  const rows = () => Array.from(screen.getByTestId("solve-list").children);
  const history = [10_000, 11_000, 12_000, 13_000].map((timeMs, index) => ({
    id: `old-${index}`,
    timeMs,
    createdAt: new Date(Date.now() - (4 - index) * 60_000),
  }));

  it("без сборок панели нет", () => {
    render(<TimerWorkspace canSave />);
    expect(screen.queryByTestId("last-solve")).toBeNull();
  });

  it("+2 и DNF ставятся, заменяют друг друга, снимаются, и средние их учитывают", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave initialSolves={history} />);
    await solve(user, 11_500);
    // 10 и 13 отброшены: (11 + 12 + 11,5) / 3.
    expect(screen.getByTestId("ao5").textContent).toBe("11.50");

    await user.click(button("+2"));
    expect(setSolvePenaltyMock).toHaveBeenLastCalledWith("solve-1", "plusTwo");
    expect(button("+2").getAttribute("aria-pressed")).toBe("true");
    expect(rows()[0].textContent).toContain("13.50");
    expect(screen.getByTestId("ao5").textContent).toBe("12.00");

    await user.click(button("DNF"));
    expect(setSolvePenaltyMock).toHaveBeenLastCalledWith("solve-1", "dnf");
    expect(button("+2").getAttribute("aria-pressed")).toBe("false");
    expect(rows()[0].textContent).toContain("DNF");

    await user.click(button("DNF"));
    expect(setSolvePenaltyMock).toHaveBeenLastCalledWith("solve-1", "none");
    expect(screen.getByTestId("ao5").textContent).toBe("11.50");
  });

  it("удаление убирает сборку, средние пересчитываются", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave initialSolves={history} />);
    await solve(user, 11_500);

    await user.click(button("Удалить"));

    expect(deleteSolveMock).toHaveBeenCalledWith("solve-1");
    expect(rows()).toHaveLength(4);
    expect(screen.getByTestId("ao5").textContent).toBe("-");
  });

  it("до ответа сервера кнопки недоступны", async () => {
    let answer: (value: { success: true; id: string }) => void = () => {};
    saveSolveMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);
    await solve(user, 5_000);
    expect(button("Удалить").disabled).toBe(true);

    await act(async () => answer({ success: true, id: "поздний" }));
    expect(button("Удалить").disabled).toBe(false);
    await user.click(button("DNF"));
    expect(setSolvePenaltyMock).toHaveBeenCalledWith("поздний", "dnf");
  });

  it("отказ сервера и обрыв сети видны, а сборка на экране не меняется", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    setSolvePenaltyMock.mockResolvedValue({ success: false, error: "Сборка не найдена" });
    deleteSolveMock.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);
    await solve(user, 5_000);

    await user.click(button("+2"));
    expect(panel().getByRole("alert").textContent).toBe("Сборка не найдена");
    expect(rows()[0].textContent).toContain("5.00");

    await user.click(button("Удалить"));
    expect(panel().getByRole("alert").textContent).toBe("Не удалось изменить сборку");
    expect(rows()).toHaveLength(1);
    expect(button("Удалить").disabled).toBe(false);
  });

  it("аноним и незаписанная сборка правятся только на экране", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TimerWorkspace canSave={false} />);
    await solve(user, 5_000);
    await user.click(button("+2"));
    expect(rows()[0].textContent).toContain("7.00");
    unmount();

    saveSolveMock.mockResolvedValue({ success: false, error: "Не удалось сохранить результат" });
    render(<TimerWorkspace canSave />);
    await solve(user, 6_000);
    await user.click(button("Удалить"));
    expect(screen.queryByTestId("last-solve")).toBeNull();

    expect(setSolvePenaltyMock).not.toHaveBeenCalled();
    expect(deleteSolveMock).not.toHaveBeenCalled();
  });

  /*
    Контракт переписан вместе с #129. Раньше пробел силыком принадлежал таймеру:
    он стартовал замер и глушил нажатие сфокусированной кнопки. Теперь клавиша
    доставает кнопке, а таймер в стороне — так работает любой сайт и так требует
    доступность. Замер не стартует, пока фокус на кнопке.
  */
  it("пробел на сфокусированной кнопке — её клавиша, таймер не при делах", async () => {
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);
    await solve(user, 5_000);
    expect(screen.getByTestId("timer").getAttribute("data-state")).toBe("IDLE");

    /*
      Мышь фокуса кнопке не отдаёт — оставлено от #122: клик по «+2» не должен
      потом отбирать пробел у таймера.
    */
    await user.click(button("+2"));
    expect(document.activeElement).not.toBe(button("+2"));

    act(() => button("Удалить").focus());
    await user.keyboard("[Space>]");
    await user.keyboard("[/Space]");

    // Кнопка нажала сама себя: сборка удалена.
    expect(deleteSolveMock).toHaveBeenCalledWith("solve-1");
    // А таймер не вмешивался: замер не взведён, экран не гас.
    expect(document.documentElement.dataset.focus).toBe("off");
    expect(screen.getByTestId("timer").getAttribute("data-state")).toBe("IDLE");
  });
});

describe("TimerWorkspace: ворота до первого скрамбла", () => {
  it("без скрамбла таймера нет — взвести замер нечем", () => {
    mockScramble.__setMode("pending");
    render(<TimerWorkspace canSave />);
    expect(screen.queryByTestId("timer")).toBeNull();
    expect(screen.getByTestId("timer-waiting").textContent).toContain("Таймер включится");
  });

  it("со скрамблом таймер на месте", () => {
    render(<TimerWorkspace canSave />);
    expect(screen.getByTestId("timer")).toBeTruthy();
    expect(screen.queryByTestId("timer-waiting")).toBeNull();
  });
});

/*
  #207: сценарий сохранения между попытками. Ответ первой задержан, вторая
  уже закончилась — отказ или успех первой приходит при результате второй.
  Экран обязан показать, какой именно сборке не повезло: сообщением с номером
  замера и меткой в списке, где по времени видно потерянную строку.
*/
describe("TimerWorkspace: потерянная между замерами сборка (#207)", () => {
  it("задержанный отказ первой остаётся на её строке, когда вторая записана", async () => {
    let failFirst: (value: { success: false; error: string }) => void = () => {};
    saveSolveMock
      .mockImplementationOnce(() => new Promise((resolve) => (failFirst = resolve)))
      .mockResolvedValueOnce({ success: true, id: "вторая" });
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);

    await solve(user, 5_000); // A — ответ задержан
    await solve(user, 6_000); // Б — записалась

    await act(async () => failFirst({ success: false, error: "Сервер недоступен" }));

    // Сообщение называет первый замер, а не висящий на экране второй.
    expect(screen.getByRole("alert").textContent).toBe(
      "Не записана сборка №1: Сервер недоступен"
    );
    // В списке видно, какая запись потеряна: метка только на строке A.
    const [newest, older] = Array.from(screen.getByTestId("solve-list").children);
    expect(newest.textContent).toContain("6.00");
    expect(newest.textContent).not.toContain("не записана");
    expect(older.textContent).toContain("5.00");
    expect(older.textContent).toContain("не записана");
  });

  it("задержанный успех первой не снимает метку со второй и не гасит её отказ", async () => {
    let answerFirst: (value: { success: true; id: string }) => void = () => {};
    saveSolveMock
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ success: false, error: "Сервер недоступен" });
    const user = userEvent.setup();
    render(<TimerWorkspace canSave />);

    await solve(user, 5_000); // A — ответ задержан
    await solve(user, 6_000); // Б — отказ
    await act(async () => {});
    expect(screen.getByRole("alert").textContent).toBe(
      "Не записана сборка №2: Сервер недоступен"
    );

    await act(async () => answerFirst({ success: true, id: "первая" }));

    // Успех A касается только строки A: ошибка Б и её метка на месте.
    expect(screen.getByRole("alert").textContent).toBe(
      "Не записана сборка №2: Сервер недоступен"
    );
    const [newest, older] = Array.from(screen.getByTestId("solve-list").children);
    expect(newest.textContent).toContain("не записана");
    expect(older.textContent).not.toContain("не записана");
  });
});

/*
  #222: остановка тапом вне контейнера не должна нажимать кнопки, которые
  раскрываются в момент остановки. Пока палец ещё на экране, STOPPED уже
  снял data-focus — [data-chrome] снова кликабельны, и браузер на отпускании
  синтезирует click в точку тапа. Кнопка под пальцем срабатывать не должна.
*/
describe("TimerWorkspace: тап-остановка не рождает клик (#222)", () => {
  it("pointerdown в окне останавливает замер, а следующий click по «Новый скрамбл» не меняет скрамбл", () => {
    render(<TimerWorkspace canSave />);
    const timer = screen.getByTestId("timer");

    fireEvent.pointerDown(timer);
    fireEvent.pointerUp(timer);
    expect(timer.getAttribute("data-state")).toBe("RUNNING");
    expect(scramble()).toBe("скрамбл-1");

    const newScramble = screen.getByTestId("new-scramble");
    expect(newScramble.closest("[data-chrome]")).not.toBeNull();

    now += 5_000;
    fireEvent.pointerDown(document.body);
    expect(timer.getAttribute("data-state")).toBe("STOPPED");
    // Остановка замера сама выдала следующий скрамбл.
    expect(scramble()).toBe("скрамбл-2");
    const issued = mockScramble.__issued();

    // Синтезированный клик от того же тапа не должен дойти до кнопки;
    // браузер синтезирует клик тапа с detail > 0.
    fireEvent.click(newScramble, { detail: 1 });

    expect(timer.getAttribute("data-state")).toBe("STOPPED");
    expect(mockScramble.__issued()).toBe(issued);
    expect(scramble()).toBe("скрамбл-2");
  });

  function pointer(type: "pointerdown" | "pointercancel", pointerId: number) {
    // При отсутствии PointerEvent среда тестов теряет pointerId из параметров события.
    fireEvent(document.body, Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId }));
  }

  it("после pointercancel независимый click() кнопки срабатывает (#222)", async () => {
    // Воспроизведение владельца: тап отменён — синтезированного клика не
    // будет, перехватчик обязан сняться, а не глушить чужие кнопки до таймаута.
    render(<TimerWorkspace canSave />);
    const timer = screen.getByTestId("timer");

    fireEvent.keyDown(window, { code: "Space", key: " " });
    fireEvent.keyUp(window, { code: "Space", key: " " });
    expect(timer.getAttribute("data-state")).toBe("RUNNING");

    now += 5_000;
    pointer("pointerdown", 17);
    expect(timer.getAttribute("data-state")).toBe("STOPPED");
    await act(async () => {});

    pointer("pointercancel", 17);
    act(() => screen.getByTestId("new-scramble").click());

    expect(scramble()).toBe("скрамбл-3");
  });

  it("клик с detail === 0 проходит сквозь живой перехватчик (#222)", async () => {
    // Клавиатурная активация даёт click с detail === 0: это не синтезированный
    // клик тапа, перехватчик не имеет права её глушить.
    render(<TimerWorkspace canSave />);
    const timer = screen.getByTestId("timer");

    fireEvent.pointerDown(timer);
    fireEvent.pointerUp(timer);
    expect(timer.getAttribute("data-state")).toBe("RUNNING");

    now += 5_000;
    pointer("pointerdown", 17);
    expect(timer.getAttribute("data-state")).toBe("STOPPED");
    await act(async () => {});

    act(() => screen.getByTestId("new-scramble").click());

    expect(scramble()).toBe("скрамбл-3");
  });

  it.each([
    { cancelled: 17, expected: "скрамбл-3" },
    { cancelled: 23, expected: "скрамбл-2" },
  ])("при остановке указателем 17 и отмене $cancelled остаётся $expected (#222)", async ({ cancelled, expected }) => {
    render(<TimerWorkspace canSave />);
    const timer = screen.getByTestId("timer");

    fireEvent.pointerDown(timer);
    fireEvent.pointerUp(timer);
    expect(timer.getAttribute("data-state")).toBe("RUNNING");

    now += 5_000;
    pointer("pointerdown", 17);
    expect(timer.getAttribute("data-state")).toBe("STOPPED");
    await act(async () => {});

    pointer("pointercancel", cancelled);
    fireEvent.click(screen.getByTestId("new-scramble"), { detail: 1 });

    expect(scramble()).toBe(expected);
  });
});
