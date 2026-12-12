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

    // Урок не заблокирован: человек листает шаги. Следующая запись проходит.
    await user.click(screen.getByRole("button", { name: /^1\. / }));
    await settle();

    expect(currentStep()).toMatch(/^1\./);
    expect(screen.getByTestId("lesson-cube")).toBeTruthy();
    expect(saveFailedNote()).toBeNull();
  });
});
