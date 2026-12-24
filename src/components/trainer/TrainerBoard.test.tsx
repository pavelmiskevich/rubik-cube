/**
 * @jest-environment jsdom
 */

/*
  Доска тренажёра: кнопки граней (#129) и доска хода (#132) — скрамбл, сброс,
  строка ходов, отмена, признак «собрано». Заменён только 3D-куб: WebGL в jsdom
  нет. Подмена держит контракт настоящего куба (RubiksCube.tsx), как
  LessonPlayer.test.tsx:

  - rotateSlice доигрывает (микрозадача), зовёт onRotateEnd и разрешается;
    о ходе не сообщает — программный поворот мимо onMove;
  - ход рукой — onRotateEnd, затем микрозадачей onMove;
  - поворот среднего среза — onRotateEnd без onMove.

  Жесты тест вызывает сам на свойствах подменённого куба — их доска ему же и
  передала.
*/

import { forwardRef, useEffect, useRef, useImperativeHandle } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TrainerBoard from "./TrainerBoard";
import type { Move } from "@/lib/cube/moves";

interface CubeProps {
  onRotateEnd?: () => void;
  onMove?: (move: Move) => void;
}

const journal: {
  turns: string[];
  mounts: number;
  props: CubeProps | null;
  /** false — куб приходит, но сцены нет (ref не пристёгнут): как до загрузки WebGL. */
  attach: boolean;
} = { turns: [], mounts: 0, props: null, attach: true };

jest.mock("@/components/cube/RubiksCube", () => ({
  __esModule: true,
  // Совпадение имён с параметрами настоящего rotateSlice — по контракту ref.
  default: forwardRef(function FakeCube(props: CubeProps, ref: unknown) {
    const propsRef = useRef(props);
    useEffect(() => {
      propsRef.current = props;
      journal.props = props;
    });

    // attach=false — ref не пристёгнут: сцена ещё не собрана, куб молчит.
    useImperativeHandle(journal.attach ? ref : null, () => ({
      rotateSlice: async (axis: "x" | "y" | "z", index: number, direction: number) => {
        journal.turns.push(`${axis}${index}${direction > 0 ? "+" : "-"}`);
        // Конец поворота — затем разрешение промиса, порядком как в кубе.
        await Promise.resolve();
        propsRef.current.onRotateEnd?.();
      },
    }));

    useEffect(() => {
      journal.mounts += 1;
    }, []);

    return null;
  }),
}));

/*
  Ожидаемые срезы взяты не из bridge.ts, а из согласия моста со сценой,
  закреплённого в bridge.test.ts: грань — это ось и конец, поворот по часовой
  (вид снаружи) — отрицательной координате конца. Например U — верх y (index 1),
  по часовой — direction -1.
*/
const EXPECTED: { name: string; turn: string; twice?: boolean }[] = [
  { name: "Повернуть верхнюю грань по часовой стрелке (U)", turn: "y1-" },
  { name: "Повернуть верхнюю грань против часовой стрелки (U′)", turn: "y1+" },
  { name: "Повернуть верхнюю грань на пол-оборота (U2)", turn: "y1-", twice: true },
  { name: "Повернуть нижнюю грань по часовой стрелке (D)", turn: "y-1+" },
  { name: "Повернуть нижнюю грань против часовой стрелки (D′)", turn: "y-1-" },
  { name: "Повернуть нижнюю грань на пол-оборота (D2)", turn: "y-1+", twice: true },
  { name: "Повернуть левую грань по часовой стрелке (L)", turn: "x-1+" },
  { name: "Повернуть левую грань против часовой стрелки (L′)", turn: "x-1-" },
  { name: "Повернуть левую грань на пол-оборота (L2)", turn: "x-1+", twice: true },
  { name: "Повернуть правую грань по часовой стрелке (R)", turn: "x1-" },
  { name: "Повернуть правую грань против часовой стрелки (R′)", turn: "x1+" },
  { name: "Повернуть правую грань на пол-оборота (R2)", turn: "x1-", twice: true },
  { name: "Повернуть переднюю грань по часовой стрелке (F)", turn: "z1-" },
  { name: "Повернуть переднюю грань против часовой стрелки (F′)", turn: "z1+" },
  { name: "Повернуть переднюю грань на пол-оборота (F2)", turn: "z1-", twice: true },
  { name: "Повернуть заднюю грань по часовой стрелке (B)", turn: "z-1+" },
  { name: "Повернуть заднюю грань против часовой стрелки (B′)", turn: "z-1-" },
  { name: "Повернуть заднюю грань на пол-оборота (B2)", turn: "z-1+", twice: true },
];

const R: Move = { face: "R", turn: 1 };

beforeEach(() => {
  journal.turns.length = 0;
  journal.mounts = 0;
  journal.props = null;
  journal.attach = true;
});

/** Дать доиграть поворотам и проверке после них — она стоит таймером. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

/** Ход рукой: конец поворота, затем ход микрозадачей — так шлёт жест. */
async function turnByHand(move: Move) {
  await act(async () => {
    const props = journal.props!;
    props.onRotateEnd?.();
    await Promise.resolve();
    props.onMove?.(move);
  });
  await settle();
}

/** Поворот среднего среза: конец есть, хода в нотации граней нет. */
async function turnMiddleSlice() {
  await act(async () => {
    journal.props!.onRotateEnd?.();
  });
  await settle();
}

const movesLine = () => screen.getByTestId("trainer-moves");
const statusLine = () => screen.getByRole("status");
// jest-dom в проекте нет — состояние кнопки читаем напрямую из DOM.
const undoButton = () =>
  screen.getByRole("button", { name: "Отменить ход" }) as HTMLButtonElement;

describe("TrainerBoard: повороты граней кнопками", () => {
  it("восемнадцать кнопок в группе — все ходы нотации, включая пол-оборота", () => {
    render(<TrainerBoard />);
    const group = screen.getByRole("group", { name: "Повороты граней" });
    expect(within(group).getAllByRole("button")).toHaveLength(18);
    for (const { name } of EXPECTED) {
      expect(within(group).getByRole("button", { name })).toBeTruthy();
    }
  });

  it("каждая кнопка крутит свою грань: четверть, обратная четверть, две четверти", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });

    for (const { name, turn, twice } of EXPECTED) {
      await user.click(within(group).getByRole("button", { name }));
      expect(journal.turns.at(-1)).toBe(turn);
      if (twice) expect(journal.turns.at(-2)).toBe(turn);
    }
  });

  it("кнопки лежат в группе с названием — скринридер объявляет их вместе", () => {
    render(<TrainerBoard />);
    expect(screen.getByRole("group", { name: "Повороты граней" })).toBeTruthy();
  });
});

describe("TrainerBoard: строка ходов", () => {
  it("пустая строка на свежем кубе, «Отменить ход» недоступна", () => {
    render(<TrainerBoard />);
    expect(movesLine().textContent).toBe("");
    expect(undoButton().disabled).toBe(true);
  });

  it("ход кнопкой записывается в нотации, пол-оборота — двойкой", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });

    await user.click(within(group).getByRole("button", { name: EXPECTED[9].name }));
    await waitFor(() => expect(movesLine().textContent).toBe("R"));

    await user.click(within(group).getByRole("button", { name: EXPECTED[11].name }));
    await waitFor(() => expect(movesLine().textContent).toBe("R R2"));
  });

  it("ход рукой записывается так же, как кнопка", async () => {
    render(<TrainerBoard />);
    await turnByHand({ face: "U", turn: 3 });
    expect(movesLine().textContent).toBe("U'");
  });
});

describe("TrainerBoard: признак «собрано»", () => {
  it("четвёрка R на одной грани собирает куб — и это сказано, пятый R — снова нет", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });
    const r = within(group).getByRole("button", { name: EXPECTED[9].name });

    for (let i = 0; i < 3; i++) {
      await user.click(r);
    }
    await waitFor(() => expect(movesLine().textContent).toBe("R R R"));
    expect(statusLine().textContent).not.toContain("Куб собран");

    await user.click(r);
    await waitFor(() => expect(statusLine().textContent).toContain("Куб собран"));

    await user.click(r);
    await waitFor(() => expect(movesLine().textContent).toBe("R R R R R"));
    expect(statusLine().textContent).not.toContain("Куб собран");
  });

  it("на собранном кубе без ходов ничего не сообщает", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });
    const r = within(group).getByRole("button", { name: EXPECTED[9].name });
    const undo = screen.getByRole("button", { name: "Отменить ход" });

    await user.click(r);
    await user.click(undo);
    await waitFor(() => expect(movesLine().textContent).toBe(""));
    expect(statusLine().textContent).toBe("");
  });
});

describe("TrainerBoard: отмена хода", () => {
  it("снимает последний ход и проигрывает обратный поворот", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });

    await user.click(within(group).getByRole("button", { name: EXPECTED[9].name }));
    await waitFor(() => expect(movesLine().textContent).toBe("R"));

    await user.click(screen.getByRole("button", { name: "Отменить ход" }));
    await waitFor(() => expect(movesLine().textContent).toBe(""), { timeout: 3000 });
    // R — x1-, обратный ему — x1+, сыгран после снятого хода.
    expect(journal.turns.at(-1)).toBe("x1+");
  });

  it("отменяет и ход рукой", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();

    await turnByHand(R);
    expect(movesLine().textContent).toBe("R");

    await user.click(screen.getByRole("button", { name: "Отменить ход" }));
    await waitFor(() => expect(movesLine().textContent).toBe(""), { timeout: 3000 });
    expect(journal.turns.at(-1)).toBe("x1+");
  });
});

describe("TrainerBoard: перемешивание", () => {
  it("ставит скрамбл на куб и в строку ходов — тем же порядком", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Перемешать" }));
    await waitFor(() => expect(movesLine().textContent).not.toBe(""), { timeout: 5000 });

    const scramble = screen.getByTestId("trainer-scramble").textContent!;
    expect(scramble).toMatch(/^[UDLRFB]['2]?(?: [UDLRFB]['2]?){15,}$/);
    // Строка ходов — тот же скрамбл: сыгран ровно то, что показано.
    expect(movesLine().textContent).toBe(scramble);
    // Четвертей не меньше, чем ходов: пол-оборота — это два поворота.
    expect(journal.turns.length).toBeGreaterThanOrEqual(scramble.split(" ").length);
  });
});

describe("TrainerBoard: сброс", () => {
  it("собирает куб заново: строки пустые, куб пересобран", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });

    await user.click(within(group).getByRole("button", { name: EXPECTED[9].name }));
    await waitFor(() => expect(movesLine().textContent).toBe("R"));
    const mountsBefore = journal.mounts;

    await user.click(screen.getByRole("button", { name: "Сбросить" }));
    expect(movesLine().textContent).toBe("");
    expect(screen.queryByTestId("trainer-scramble")).toBeNull();
    expect(statusLine().textContent).toBe("");
    expect(journal.mounts).toBe(mountsBefore + 1);
  });

  it("сброс снимает расхождение от среднего среза", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();

    await turnMiddleSlice();
    expect(statusLine().textContent).toContain("средним слоем");

    await user.click(screen.getByRole("button", { name: "Сбросить" }));
    expect(statusLine().textContent).toBe("");
  });
});

describe("TrainerBoard: средний срез", () => {
  it("поворот без хода в нотации — расхождение: отмена выключена, «собрано» молчит", async () => {
    render(<TrainerBoard />);
    const group = screen.getByRole("group", { name: "Повороты граней" });

    await turnMiddleSlice();
    expect(statusLine().textContent).toContain("средним слоем");
    // Вердикта «Куб собран!» в рассинхроне нет (в тексте уведомления фраза
    // встречается как название отключённого признака — сверяемся со знаком).
    expect(statusLine().textContent).not.toContain("Куб собран!");
    expect(undoButton().disabled).toBe(true);

    // Ходы после этого продолжают писаться — но признак «собрано» скрыт.
    await act(async () => {
      within(group)
        .getAllByRole("button")
        .find((button) => button.textContent === "R")!
        .click();
    });
    await waitFor(() => expect(movesLine().textContent).toBe("R"));
    expect(statusLine().textContent).not.toContain("Куб собран!");
  });

  it("жесты и кнопки вперемешку — не расхождение, порядок ходов по завершению", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();
    const group = screen.getByRole("group", { name: "Повороты граней" });

    await user.click(within(group).getByRole("button", { name: EXPECTED[9].name }));
    await waitFor(() => expect(movesLine().textContent).toBe("R"));
    await turnByHand({ face: "U", turn: 1 });
    expect(movesLine().textContent).toBe("R U");
    expect(statusLine().textContent).not.toContain("средним слоем");
    expect(undoButton().disabled).toBe(false);
  });
});

describe("TrainerBoard: куб ещё не собран", () => {
  /*
    Куб поднимается отдельным чанком, и до готовности сцены повороты бессмысленны.
    Молча несработавшая кнопка — так было до #132, и именно из-за этого e2e #129
    проверял только «нет ошибок в консоли». Теперь недоступность видна: кнопки
    выключены, а «Сбросить» работает всегда — ему куб не нужен.
  */
  it("до готовности куба повороты, перемешивание и отмена недоступны", () => {
    journal.attach = false;
    render(<TrainerBoard />);

    const group = screen.getByRole("group", { name: "Повороты граней" });
    const turnsInGroup = within(group).getAllByRole("button") as HTMLButtonElement[];
    expect(turnsInGroup).toHaveLength(18);
    for (const button of turnsInGroup) {
      expect(button.disabled).toBe(true);
    }
    expect((screen.getByRole("button", { name: "Перемешать" }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(undoButton().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Сбросить" }) as HTMLButtonElement).disabled).toBe(
      false
    );
  });
  // Пауза между сбросом и готовностью новой сцены в jsdom не видна: подмена
  // пристёгивается в том же коммите. Её закрывает e2e — после «Сбросить» там
  // ждут, когда повороты снова станут доступными.
});
