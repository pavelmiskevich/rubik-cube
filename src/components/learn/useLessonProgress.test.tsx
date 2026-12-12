/**
 * @jest-environment jsdom
 */

/*
  Две вкладки одного урока на общем localStorage (#197). Вторая вкладка
  открыта до завершения и помнит урок без отметки: записывая свой шаг, она не
  должна снимать завершение в хранилище — иначе после перезагрузки списка курса
  пройденный урок снова незавершён, а следующий блок требует пройти его ещё раз.
*/

import { render, screen } from "@testing-library/react";
import LessonGate from "./LessonGate";
import { useLessonProgress } from "./useLessonProgress";
import { COURSE_SHAPES, readLocalProgress } from "@/lib/lessonProgress";
import { getLesson } from "@/content/lessons";

// Гостю серверное действие не нужно, а настоящий модуль тянет за собой базу.
jest.mock("@/actions/progress", () => ({ saveLessonProgress: jest.fn() }));

const LESSON = getLesson("last-layer-permutation");
if (!LESSON) throw new Error("тесту нужен урок last-layer-permutation");
const LAST_STEP = LESSON.steps.length - 1;

/** Вкладка урока гостя: только хук, шагами управляют пропсы, как в LessonPlayer. */
function Tab({ stepIndex, completed }: { stepIndex: number; completed: boolean }) {
  useLessonProgress({
    slug: LESSON.slug,
    signedIn: false,
    initial: null,
    stepIndex,
    completed,
    onResume: () => {},
  });
  return null;
}

const stored = () => readLocalProgress(localStorage, COURSE_SHAPES)[LESSON.slug];

describe("две вкладки урока на общем хранилище", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("шаг устаревшей вкладкой обновляет шаг, но не снимает завершение", () => {
    const first = render(<Tab stepIndex={0} completed={false} />);
    const second = render(<Tab stepIndex={0} completed={false} />);

    // Первая вкладка доходит до последнего шага — завершение в хранилище.
    first.rerender(<Tab stepIndex={LAST_STEP} completed />);
    expect(stored()).toEqual({ stepIndex: LAST_STEP, completed: true });

    // Вторая открыта до завершения и про отметку не знает: пишет шаг второй.
    second.rerender(<Tab stepIndex={1} completed={false} />);
    expect(stored()).toEqual({ stepIndex: 1, completed: true });
  });

  it("после перезагрузки следующий блок курса остаётся доступным", async () => {
    const first = render(<Tab stepIndex={0} completed={false} />);
    const second = render(<Tab stepIndex={0} completed={false} />);
    first.rerender(<Tab stepIndex={LAST_STEP} completed />);
    second.rerender(<Tab stepIndex={1} completed={false} />);

    // «Перезагрузить список курса»: ворота блока монтируются заново и читают
    // то, что осталось в хранилище.
    render(
      <LessonGate
        prerequisite={{ slug: LESSON.slug, title: LESSON.title }}
        signedIn={false}
        initial={null}
      >
        <p data-testid="speed-block">Скоростной метод</p>
      </LessonGate>
    );

    expect(await screen.findByTestId("speed-block")).toBeTruthy();
  });
});
