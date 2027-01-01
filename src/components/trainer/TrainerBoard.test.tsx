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

  journal.slow включает настоящий ход времени: rotateSlice идёт duration
  (по умолчанию 300 мс, как DEFAULT_DURATION в кубе) и разрешается таймером —
  так в тестах видно гонки, которые на мгновенной подмене не воспроизводятся:
  между четвертями пол-оборота успевает вклиниться другой ход, а «Отменить
  ход» просыпается раньше, чем R2 доиграет.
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
  /** true — rotateSlice идёт duration таймером: ход занимает время, как в кубе. */
  slow: boolean;
  /**
   * true — очередь как SliceQueue в кубе: каждая четверть стартует только
   * после конца предыдущей. В режиме slow четверти идут параллельно, и ход
   * R2 длится 300 мс вместо честных 600 — сериализованные гонки на нём
   * не воспроизводятся.
   */
  serial: boolean;
} = { turns: [], mounts: 0, props: null, attach: true, slow: false, serial: false };

// Цепочка «предыдущего поворота» для serial-режима — FIFO, как очередь куба.
let serialTail: Promise<unknown> = Promise.resolve();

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
      rotateSlice: (axis: "x" | "y" | "z", index: number, direction: number, duration = 300) => {
        journal.turns.push(`${axis}${index}${direction > 0 ? "+" : "-"}`);
        if (journal.serial) {
          // SliceQueue: старт строго после конца предыдущего; конец поворота —
          // затем разрешение, порядком как в кубе.
          const started = serialTail.then(
            () =>
              new Promise<boolean>((resolve) =>
                setTimeout(() => {
                  propsRef.current.onRotateEnd?.();
                  resolve(true);
                }, duration)
              )
          );
          serialTail = started.then(
            () => undefined,
            () => undefined
          );
          return started;
        }
        if (journal.slow) {
          // Тот же порядок, что в кубе: конец поворота — затем разрешение.
          return new Promise<boolean>((resolve) =>
            setTimeout(() => {
              propsRef.current.onRotateEnd?.();
              resolve(true);
            }, duration)
          );
        }
        // Конец поворота — затем разрешение промиса, порядком как в кубе.
        return Promise.resolve().then(() => {
          propsRef.current.onRotateEnd?.();
          return true;
        });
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
  journal.slow = false;
  journal.serial = false;
  serialTail = Promise.resolve();
});

// Гонки живут на фейковых таймерах; возвращаем настоящие после каждого теста.
afterEach(() => {
  jest.useRealTimers();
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

// Кнопка хода по часовой для грани — та же подпись aria, что у доски.
const FACES_RU: Record<string, string> = {
  U: "верхнюю",
  D: "нижнюю",
  L: "левую",
  R: "правую",
  F: "переднюю",
  B: "заднюю",
};
const faceButton = (face: string) =>
  screen.getByRole("button", {
    name: `Повернуть ${FACES_RU[face]} грань по часовой стрелке (${face})`,
  });
const halfFaceButton = (face: string) =>
  screen.getByRole("button", {
    name: `Повернуть ${FACES_RU[face]} грань на пол-оборота (${face}2)`,
  });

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

/*
  Гонки из ревью PR #268. Живут на фейковых таймерах и медленной подмене куба:
  очередь SliceQueue в подмене не поднять (нет WebGL), но порядок вызовов
  rotateSlice — тот же, и именно он выдаёт рассинхрон: journal.turns — что
  физически крутится, movesLine — что записала модель.
*/
describe("TrainerBoard: гонки ходов (ревью #268)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    journal.slow = true;
  });

  it("быстрые R2 и U: строка ходов повторяет фактический порядок поворотов куба", async () => {
    render(<TrainerBoard />);

    // R2 и U — в одном тике, вторая четверть R2 ещё не в очереди.
    act(() => {
      halfFaceButton("R").click();
      faceButton("U").click();
    });
    // Доигрываем с запасом: на подмене четверти идут параллельно, в настоящем
    // кубе их сериализует SliceQueue — важен порядок постановки в очередь.
    // Асинхронная прокрутка таймеров — как в браузере: каждый конец поворота
    // доигрывает до следующего, иначе сверка «check» застала бы очередь
    // опознаний пустой и flags desynced вспыхнул бы на ровном месте.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1500);
    });

    // Физически куб крутит R, R, U — R2 не расслоился чужой гранью.
    expect(journal.turns).toEqual(["x1-", "x1-", "y1-"]);
    // Модель записывает те же ходы в том же порядке и без desynced.
    expect(movesLine().textContent).toBe("R2 U");
    expect(statusLine().textContent).not.toContain("средним слоем");
  });

  it("сброс посреди R2: новый куб не крутится сам и не переходит в desynced", async () => {
    render(<TrainerBoard />);

    act(() => {
      halfFaceButton("R").click();
    });
    act(() => {
      jest.advanceTimersByTime(100); // первая четверть R2 в полёте
    });
    const mountsBefore = journal.mounts;

    act(() => {
      screen.getByRole("button", { name: "Сбросить" }).click();
    });
    expect(journal.mounts).toBe(mountsBefore + 1);
    journal.turns.length = 0; // с этого момента — только повороты нового куба

    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });

    // Снятое продолжение R2 не крутит новый куб…
    expect(journal.turns).toEqual([]);
    // …и свежий куб не считается разошедшимся (own-quarter без живого куба).
    expect(statusLine().textContent).toBe("");
    expect(movesLine().textContent).toBe("");
  });

  it("сброс посреди скрамбла: старый скрамбл не сбрасывает busy нового", async () => {
    render(<TrainerBoard />);
    const scrambleButton = () =>
      screen.getByRole("button", { name: "Перемешать" }) as HTMLButtonElement;

    act(() => {
      scrambleButton().click(); // скрамбл №1: пауза GESTURE_SETTLE_MS
    });
    act(() => {
      jest.advanceTimersByTime(100);
    });

    act(() => {
      screen.getByRole("button", { name: "Сбросить" }).click(); // busy=false, новое поколение
    });
    act(() => {
      scrambleButton().click(); // скрамбл №2: busy=true
    });

    // Колбэк скрамбла №1 просыпается раньше №2 (его пауза началась на 100 мс
    // раньше) и не имеет права гасить busy операции №2: пока №2 идёт, кнопка
    // «Перемешать» остаётся недоступной.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(350);
    });
    expect(scrambleButton().disabled).toBe(true);
    // Снятый скрамбл №1 при этом ничего не записал.
    expect(movesLine().textContent).toBe("");
  });

  it("undo не догоняет незавершённый R2: ходы блокируются на отмену, очередь дожидается", async () => {
    render(<TrainerBoard />);

    // У — записан.
    act(() => {
      faceButton("U").click();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(movesLine().textContent).toBe("U");

    // R2 — в полёте (2×300 мс); сразу «Отменить ход».
    act(() => {
      halfFaceButton("R").click();
    });
    act(() => {
      undoButton().click();
    });

    // Пока идёт операция отмены, кнопки граней недоступны — иначе ход вклинится
    // между снятым и обратным поворотом.
    const group = screen.getByRole("group", { name: "Повороты граней" });
    for (const button of within(group).getAllByRole("button") as HTMLButtonElement[]) {
      expect(button.disabled).toBe(true);
    }

    // Прокручиваем время отдельными act: на границе каждого React доигрывает
    // commit и пассивные эффекты. Здесь подмена крутит четверти параллельно:
    // R2 завершается (t=700) раньше таймера отмены (t=850), и это путь
    // «отмена дожидается уже разрешившейся очереди». Случай, когда таймер
    // будится посреди сериализованного R2 и продолжение пробуждается в одной
    // микрозадачной цепи с записью хода, закрыт сюитой ниже на serial-подмене:
    // ни один кадр отрисовки между dispatch и его же await-продолжением
    // вклиниться не может.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300); // R2 доиграл, «R2» в строке
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(150); // таймер отмены: ждёт очередь, снимает R2
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400); // обратный R2 доигрывает, сверка чистая
    });

    // Отменён именно R2, а не U: после «U, R, R» куб докрутил обратный к R2
    // ход — пол-оборота он сам себе обратный, значит ещё две четверти R.
    // Модель осталась в «U».
    expect(journal.turns).toEqual(["y1-", "x1-", "x1-", "x1-", "x1-"]);
    expect(movesLine().textContent).toBe("U");
    expect(statusLine().textContent).not.toContain("средним слоем");
  });
});

/*
  Раунд 2 ревью #268: сериализованная очередь, как SliceQueue в кубе. R2 идёт
  2×300 мс, а таймер отмены — 450 мс с момента клика: при «Отменить» в первые
  ~150 мс R2 таймер будится ДО конца хода, и продолжение `await ownTail`
  просыпается в той же микрозадачной цепи, что и разрешение последней четверти
  с записью хода. Коммит React — задача Scheduler'а, кадр в эту цепь не
  вклиниться: чтение last хода обязано видеть запись синхронно, без ожидания
  пассивного эффекта.
*/
describe("TrainerBoard: отмена на сериализованной очереди (ревью #268, раунд 2)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    journal.slow = true;
    journal.serial = true;
  });

  const press = (init: KeyboardEventInit) => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    });
  };

  it("R2 в очереди и сразу «Отменить»: снимается R2, а не предыдущий U", async () => {
    render(<TrainerBoard />);

    act(() => {
      faceButton("U").click();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(movesLine().textContent).toBe("U");

    // Сериализованный R2: четверти 400→700 и 700→1000. «Отменить» — сразу:
    // её таймер горит на t=850, то есть внутри второй четверти R2.
    act(() => {
      halfFaceButton("R").click();
    });
    act(() => {
      undoButton().click();
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(450); // t=850: таймер отмены, висит на очереди
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(150); // t=1000: R2 доиграл, отмена идёт в этой же цепи
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(700); // обратный к R2 (2×300) доигрывает, сверка чистая
    });

    // Физика равна модели: снят R2 — ещё две четверти R обратным пол-оборотом,
    // а не предыдущий U (у него был бы y1+).
    expect(journal.turns).toEqual(["y1-", "x1-", "x1-", "x1-", "x1-"]);
    expect(journal.turns).not.toContain("y1+");
    expect(movesLine().textContent).toBe("U");
    expect(statusLine().textContent).not.toContain("средним слоем");
  });

  it("ход с клавиатуры в очереди и сразу «Отменить»: снимается он, не предыдущий", async () => {
    render(<TrainerBoard />);

    press({ code: "KeyU", key: "u" });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(movesLine().textContent).toBe("U");

    // R с клавиатуры: четверть 400→700. «Отменить» сразу — её таймер (t=850)
    // будится после записи R (t=700), но без единого коммита между ними.
    press({ code: "KeyR", key: "r" });
    act(() => {
      undoButton().click();
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(900); // t=1300: R доиграл, снятие стартовало в его цепи
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400); // R′ доиграл
    });

    // Снят именно R (обратная четверть x1+), а не U (y1+).
    expect(journal.turns).toEqual(["y1-", "x1-", "x1+"]);
    expect(journal.turns).not.toContain("y1+");
    expect(movesLine().textContent).toBe("U");
    expect(statusLine().textContent).not.toContain("средним слоем");
  });
});

/*
  Горячие клавиши ходов (#132): U/D/L/R/F/B, Shift — против часовой. Пробел и
  клавиши прокрутки не перехватываются; Ctrl/Meta/Alt, автоповтор, поля ввода и
  кнопки — не ход.
*/
describe("TrainerBoard: горячие клавиши ходов", () => {
  const press = (init: KeyboardEventInit, target: EventTarget = window) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, ...init });
    act(() => {
      target.dispatchEvent(event);
    });
    return event;
  };

  it("R без модификаторов — по часовой, Shift+R — против; обе записываются в ходы", async () => {
    render(<TrainerBoard />);

    press({ code: "KeyR", key: "r" });
    await settle();
    expect(journal.turns).toEqual(["x1-"]);
    expect(movesLine().textContent).toBe("R");

    press({ code: "KeyR", key: "R", shiftKey: true });
    await settle();
    expect(journal.turns).toEqual(["x1-", "x1+"]);
    expect(movesLine().textContent).toBe("R R'");
  });

  it("модификаторы Ctrl/Meta/Alt и автоповтор — не ходы", async () => {
    render(<TrainerBoard />);

    press({ code: "KeyR", key: "r", ctrlKey: true });
    press({ code: "KeyR", key: "r", metaKey: true });
    press({ code: "KeyR", key: "r", altKey: true });
    press({ code: "KeyR", key: "r", repeat: true });
    await settle();
    expect(journal.turns).toEqual([]);
    expect(movesLine().textContent).toBe("");
  });

  it("в поле ввода и на кнопке — не ходы", async () => {
    render(<TrainerBoard />);

    const input = document.createElement("input");
    document.body.appendChild(input);
    press({ code: "KeyR", key: "r" }, input);
    input.remove();

    // Кнопка в фокусе: буква на ней — не ход (Enter/Space — её родные клавиши).
    const button = faceButton("R");
    button.focus();
    press({ code: "KeyR", key: "r" }, button);

    await settle();
    expect(journal.turns).toEqual([]);
  });

  it("пробел и клавиши прокрутки не перехватываются", async () => {
    render(<TrainerBoard />);

    for (const init of [
      { code: "Space", key: " " },
      { code: "ArrowUp", key: "ArrowUp" },
      { code: "ArrowDown", key: "ArrowDown" },
      { code: "PageUp", key: "PageUp" },
      { code: "PageDown", key: "PageDown" },
      { code: "Home", key: "Home" },
      { code: "End", key: "End" },
    ]) {
      const event = press(init);
      expect(event.defaultPrevented).toBe(false);
    }
    await settle();
    expect(journal.turns).toEqual([]);
  });

  it("на busy ход с клавиатуры не выполняется", async () => {
    render(<TrainerBoard />);

    act(() => {
      screen.getByRole("button", { name: "Перемешать" }).click(); // busy с первой же секунды
    });
    press({ code: "KeyR", key: "r" });
    expect(journal.turns).toEqual([]); // пауза скрамбла ещё не истекла — куб не дёрнулся
  });

  it("до готовности куба ход с клавиатуры не выполняется", async () => {
    journal.attach = false;
    render(<TrainerBoard />);

    press({ code: "KeyR", key: "r" });
    await settle();
    expect(journal.turns).toEqual([]);
  });

  it("на странице есть подсказка про клавиши", () => {
    render(<TrainerBoard />);
    const hint = screen.getByTestId("trainer-hotkeys");
    expect(hint.textContent).toContain("U");
    expect(hint.textContent).toContain("Shift");
  });
});
