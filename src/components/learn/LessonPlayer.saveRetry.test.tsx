/**
 * @jest-environment jsdom
 */

/*
  Ишью #181: у вошедшего отказ записи прогресса был виден лишь в консоли, а
  плеер показывал «Урок пройден» ещё до ответа сервера. Отказанная запись
  оставалась последней, и повторная отрисовка в том же состоянии её больше не
  отправляла.

  Тесты проверяют критерий приёмки: при отказе человек видит, что прогресс
  аккаунта не сохранён, и может повторить запись без повторного прохождения;
  после успешного повтора отметка встанет (перезагрузка восстановит завершённый
  урок из базы); ошибка записи не мешает продолжить занятие.

  Подмена та же, что в LessonPlayer.test.tsx: 3D-куб заменён (WebGL в jsdom
  нет), остальная связка — настоящая.
*/

import { useEffect, useRef } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import LessonPlayer from "./LessonPlayer";
import type { RubiksCubeRef } from "@/components/cube/RubiksCube";
import { getLesson } from "@/content/lessons";
import { LOCAL_PROGRESS_KEY } from "@/lib/lessonProgress";
import { parseSequence, type Move } from "@/lib/cube/moves";

const mockSave = jest.fn();

jest.mock("@/actions/progress", () => ({
  saveLessonProgress: (...args: unknown[]) => mockSave(...args),
}));

interface CubeProps {
  onCube: (cube: RubiksCubeRef | null) => void;
  onMove?: (move: Move) => void;
  onRotateEnd?: () => void;
}

/** Свойства куба, который сейчас на экране. */
const mockMounted: { props: CubeProps | null } = { props: null };

jest.mock("./LessonCube", () => ({
  __esModule: true,
  default: function FakeLessonCube(props: CubeProps) {
    const propsRef = useRef(props);
    useEffect(() => {
      propsRef.current = props;
      mockMounted.props = props;
    });

    useEffect(() => {
      let mounted = true;
      const cube: RubiksCubeRef = {
        rotateSlice: async () => {
          // Поворот доигрывает не сразу: отдаём управление, как кадр анимации.
          await Promise.resolve();
          if (!mounted) return;
          propsRef.current.onRotateEnd?.();
        },
      };
      propsRef.current.onCube(cube);
      return () => {
        mounted = false;
        propsRef.current.onCube(null);
      };
    }, []);

    return <div data-testid="lesson-cube" />;
  },
}));

const NOTATION = getLesson("notation")!;
const LAST = NOTATION.steps.length;
const TOTAL = parseSequence(NOTATION.steps[LAST - 1].algorithm).length;

/** Дать доиграть поворотам и ответам серверного действия. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

interface Deferred {
  resolve: (value: unknown) => void;
}

/**
 * Сервер, отвечающий по расписанию теста: каждая отправка висит, пока тест
 * сам не ответит на неё. Так видно, что и в какой момент уходит на сервер.
 */
function deferredServer() {
  const pending: Deferred[] = [];
  return {
    impl: () => {
      let resolve!: (value: unknown) => void;
      const promise = new Promise<unknown>((r) => {
        resolve = r;
      });
      pending.push({ resolve });
      return promise;
    },
    /** Ответить на отправку с номером index (с нуля) и доиграть ответ хуку. */
    async respond(index: number, value: unknown) {
      await act(async () => {
        pending[index].resolve(value);
      });
      await settle();
    },
  };
}

const currentStep = () =>
  within(screen.getByRole("list", { name: "Шаги урока" }))
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-current") === "step")!.textContent;

const saveFailedNote = () => screen.queryByTestId("lesson-save-failed");

/** Открыть урок вошедшим и доиграть последний шаг в «Посмотреть» до конца. */
async function completeLastStep(user: UserEvent) {
  render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={null} />);
  await settle();
  await user.click(screen.getByRole("button", { name: new RegExp(`^${LAST}\\. `) }));
  await settle();
  await user.click(screen.getByRole("button", { name: "Играть" }));
  for (let i = 0; i < TOTAL + 2; i++) await settle();
}

beforeAll(() => {
  // Ни того ни другого в jsdom нет.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  localStorage.clear();
  mockMounted.props = null;
  mockSave.mockReset();
  mockSave.mockResolvedValue({ success: true });
});

describe("вошедший: отказ сервера при завершении урока (#181)", () => {
  beforeEach(() => {
    mockSave.mockResolvedValue({
      success: false,
      error: "Слишком часто — попробуйте через 40 с",
    });
  });

  it("отказ: заметно «Прогресс аккаунта не сохранён» с повтором, без «Урок пройден» и без местной записи", async () => {
    const user = userEvent.setup();
    await completeLastStep(user);

    // Запись о завершении на сервер ушла.
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, LAST - 1, true);

    // Отказ виден на экране, не в консоли, и предлагает повтор.
    const note = saveFailedNote();
    expect(note).toBeTruthy();
    expect(note!.textContent).toMatch(/Прогресс аккаунта не сохранён/);
    expect(within(note!).getByRole("button", { name: "Сохранить ещё раз" })).toBeTruthy();

    // Сервер не подтвердил — отметка «Урок пройден» не показывается...
    expect(screen.queryByTestId("lesson-completed")).toBeNull();
    // ...а местной записи, которую можно было бы принять за сохранённую,
    // у вошедшего нет: хук пишет только на сервер.
    expect(localStorage.getItem(LOCAL_PROGRESS_KEY)).toBeNull();
  });

  it("повтор отправляет ту же запись ещё раз; после успеха сообщение уходит и «Урок пройден» встанет", async () => {
    const user = userEvent.setup();
    await completeLastStep(user);
    expect(saveFailedNote()).toBeTruthy();

    mockSave.mockResolvedValue({ success: true });
    const callsBefore = mockSave.mock.calls.length;
    await user.click(
      within(saveFailedNote()!).getByRole("button", { name: "Сохранить ещё раз" })
    );
    await settle();

    // Тот же шаг и то же завершение — без повторного прохождения урока.
    expect(mockSave.mock.calls.length).toBe(callsBefore + 1);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, LAST - 1, true);

    // Подтверждено сервером: сообщение убрано, отметка на месте — перезагрузка
    // восстановит завершённый урок из базы.
    expect(saveFailedNote()).toBeNull();
    expect(screen.getByTestId("lesson-completed").textContent).toBe("Урок пройден");
  });

  it("исключение серверного действия ведёт себя так же", async () => {
    mockSave.mockRejectedValue(new Error("сеть не ответила"));
    const user = userEvent.setup();
    await completeLastStep(user);

    const note = saveFailedNote();
    expect(note).toBeTruthy();
    expect(note!.textContent).toMatch(/Прогресс аккаунта не сохранён/);
    expect(screen.queryByTestId("lesson-completed")).toBeNull();
  });
});

describe("вошедший: ошибка записи не мешает занятию (#181)", () => {
  it("с сообщением на экране урок живёт дальше, а успешная запись снимает сообщение", async () => {
    mockSave.mockResolvedValueOnce({ success: false, error: "Не удалось сохранить прогресс" });
    const user = userEvent.setup();
    render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={null} />);
    await settle();

    // Первый же шаг отбит — сообщение появилось сразу.
    await user.click(screen.getByRole("button", { name: new RegExp(`^${LAST}\\. `) }));
    await settle();
    expect(saveFailedNote()).toBeTruthy();

    // Урок не заблокирован: человек листает шаги. Следующая запись проходит
    // (шаг 1 при пустом аккаунте — не запись, поэтому листаем на шаг 2).
    await user.click(screen.getByRole("button", { name: /^2\. / }));
    await settle();

    expect(currentStep()).toMatch(/^2\./);
    expect(screen.getByTestId("lesson-cube")).toBeTruthy();
    expect(saveFailedNote()).toBeNull();
  });
});

/*
  Замечания владельца к `a1674a3` (#181):
  1. «Сохранить ещё раз» во время отправки нового шага уходила устаревшая
     запись — и откатывала шаг в аккаунте назад;
  2. кнопка повтора не блокировалась на время запроса, серия кликов жрёт
     лимит частоты (120/мин);
  3. оптимистичный lastRef не пускал новую запись завершения после отказа и
     «Сначала» — при исправлении важно не потерять флаг завершения при
     переходе на другой шаг.
*/

const retryButton = () =>
  within(saveFailedNote()!).getByRole("button", { name: "Сохранить ещё раз" });

/** Дойти последним шагом до отказа: запись завершения сервер отбивает. */
async function reachRefusedCompletion(user: UserEvent) {
  mockSave.mockResolvedValue({ success: true });
  render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={null} />);
  await settle();
  await user.click(screen.getByRole("button", { name: new RegExp(`^${LAST}\\. `) }));
  await settle();
  // Дальше сервер отбивает: завершение до аккаунта не доходит.
  mockSave.mockResolvedValue({ success: false, error: "Не удалось сохранить прогресс" });
  await user.click(screen.getByRole("button", { name: "Играть" }));
  for (let i = 0; i < TOTAL + 2; i++) await settle();
  expect(saveFailedNote()).toBeTruthy();
  expect(screen.queryByTestId("lesson-completed")).toBeNull();
}

describe("вошедший: повтор и запись завершения по замечаниям ревью (#181)", () => {
  it("повтор во время отправки нового шага не отправляет устаревшую запись", async () => {
    const server = deferredServer();
    mockSave.mockImplementation(server.impl);
    const user = userEvent.setup();
    render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={null} />);
    await settle();

    // Шаг 1 (индекс 1) отбит: сообщение висит, повтор доступен.
    await user.click(screen.getByRole("button", { name: /^2\. / }));
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 1, false);
    await server.respond(0, { success: false, error: "Не удалось сохранить прогресс" });
    expect(retryButton().disabled).toBe(false);

    // Переход на шаг 2: его отправка в полёте. Прежний повтор недоступен…
    await user.click(screen.getByRole("button", { name: /^3\. / }));
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 2, false);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(retryButton().disabled).toBe(true);
    // …а click по нему не отправляет устаревший шаг 1, который откатил бы
    // шаг 2 в аккаунте назад.
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(2);

    // Шаг 2 тоже отбит — повтор отправляет именно его.
    await server.respond(1, { success: false, error: "Не удалось сохранить прогресс" });
    expect(retryButton().disabled).toBe(false);
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(3);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 2, false);

    await server.respond(2, { success: true });
    expect(saveFailedNote()).toBeNull();
  });

  it("двойной клик «Сохранить ещё раз» во время запроса — ровно одна отправка", async () => {
    const server = deferredServer();
    mockSave.mockImplementation(server.impl);
    const user = userEvent.setup();
    render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={null} />);
    await settle();

    await user.click(screen.getByRole("button", { name: /^2\. / }));
    await server.respond(0, { success: false, error: "Слишком часто — попробуйте через 40 с" });

    // Сообщение видно, кнопка доступна — нажимаем повтор.
    expect(saveFailedNote()!.textContent).toMatch(/Прогресс аккаунта не сохранён/);
    expect(retryButton().disabled).toBe(false);
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(2);

    // Пока повтор в полёте, кнопка не нажимаема, а сообщение остаётся на
    // месте — второй клик того же запроса не расходует.
    expect(retryButton().disabled).toBe(true);
    expect(saveFailedNote()!.textContent).toMatch(/Прогресс аккаунта не сохранён/);
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(2);

    await server.respond(1, { success: true });
    expect(saveFailedNote()).toBeNull();
  });

  it("отказ завершения: «Сначала» и повторное прохождение последнего шага шлют новую запись", async () => {
    const user = userEvent.setup();
    await reachRefusedCompletion(user);
    const callsBefore = mockSave.mock.calls.length;

    // Не повтор кнопкой, а «Сначала» и проигрывание последнего шага заново.
    await user.click(screen.getByRole("button", { name: "Сначала" }));
    await settle();
    await user.click(screen.getByRole("button", { name: "Играть" }));
    for (let i = 0; i < TOTAL + 2; i++) await settle();

    // Завершение достигнуто здесь, но в аккаунте его нет — запись уходит заново.
    expect(mockSave.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, LAST - 1, true);
    // Пока сервер не подтвердил — отметки по-прежнему нет.
    expect(screen.queryByTestId("lesson-completed")).toBeNull();
  });

  it("отказ завершения: переход на другой шаг отправляет флаг завершения, не теряя его", async () => {
    const user = userEvent.setup();
    await reachRefusedCompletion(user);
    const callsBefore = mockSave.mock.calls.length;

    await user.click(screen.getByRole("button", { name: /^2\. / }));
    await settle();

    // Запись про шаг 2, но с завершением: достигнутое здесь отказ не стирает.
    expect(mockSave).toHaveBeenCalledTimes(callsBefore + 1);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 1, true);
  });
});

/*
  Замечание владельца к `bc0d858` (#181): возврат на подтверждённый шаг во
  время полёта записи. Эффект сравнивает состояние с подтверждённым шагом и
  молчит, а прежний запрос остаётся актуальным для `seqRef`: его отказ оставляет
  повтором ушедший шаг («Сохранить ещё раз» шлёт [2, 2] при открытом шаге 1),
  а успех оставляет в аккаунте ушедший шаг, хотя открыт прежний.
*/
describe("вошедший: возврат на сохранённый шаг (#181)", () => {
  /** Аккаунт с шагом 1: человек открыл шаг 2 и вернулся на шаг 1 до ответа. */
  async function leaveStepTwoPending(user: UserEvent, server: ReturnType<typeof deferredServer>) {
    mockSave.mockImplementation(server.impl);
    render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={{ stepIndex: 1, completed: false }} />);
    await settle();
    expect(currentStep()).toMatch(/^2\./);

    await user.click(screen.getByRole("button", { name: /^3\. / })); // stepIndex 2
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 2, false);

    await user.click(screen.getByRole("button", { name: /^2\. / })); // возврат на stepIndex 1
    await settle();
    // Возврат к подтверждённому шагу сам по себе ничего не шлёт.
    expect(mockSave).toHaveBeenCalledTimes(1);
  }

  it("явный отказ после возврата на сохранённый шаг не требует повтора", async () => {
    const server = deferredServer();
    await leaveStepTwoPending(userEvent.setup(), server);

    await server.respond(0, { success: false, error: "Не удалось сохранить прогресс" });
    expect(saveFailedNote()).toBeNull();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("возврат на сохранённый шаг после отказа убирает сообщение", async () => {
    const server = deferredServer();
    mockSave.mockImplementation(server.impl);
    const user = userEvent.setup();
    render(<LessonPlayer lesson={NOTATION} signedIn initialProgress={{ stepIndex: 1, completed: false }} />);
    await settle();

    await user.click(screen.getByRole("button", { name: /^3\. / }));
    await server.respond(0, { success: false, error: "Не удалось сохранить прогресс" });
    expect(saveFailedNote()).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^2\. / }));
    expect(saveFailedNote()).toBeNull();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it("при потере ответа повтор сохраняет открытый шаг", async () => {
    const server = deferredServer();
    const user = userEvent.setup();
    await leaveStepTwoPending(user, server);

    await server.respond(0, Promise.reject(new Error("Сеть недоступна")));
    expect(saveFailedNote()).toBeTruthy();
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 1, false);
    await server.respond(1, { success: true });
    expect(saveFailedNote()).toBeNull();
  });

  it("успех ушедшей записи: текущий шаг уходит следом, повтор отвечает шагу 1", async () => {
    const server = deferredServer();
    const user = userEvent.setup();
    await leaveStepTwoPending(user, server);

    await server.respond(0, { success: true });
    // Сервер сдвинулся на шаг 2, а открыт шаг 1 — запись текущего шага идёт
    // следом, иначе в аккаунте останется шаг, с которого человек ушёл.
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 1, false);
    expect(saveFailedNote()).toBeNull();

    // И повтор после отказа следом отвечает открытому шагу 1.
    await server.respond(1, { success: false, error: "Не удалось сохранить прогресс" });
    expect(saveFailedNote()).toBeTruthy();
    await user.click(retryButton());
    expect(mockSave).toHaveBeenCalledTimes(3);
    expect(mockSave).toHaveBeenLastCalledWith(NOTATION.slug, 1, false);

    await server.respond(2, { success: true });
    expect(saveFailedNote()).toBeNull();
  });
});
