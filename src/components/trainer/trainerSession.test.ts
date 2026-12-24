/*
  Сессия тренажёра — чистый редьюсер, jsdom не нужен.

  Что здесь проверяется — атрибуция поворотов. Куб присылает `rotation-end` на
  каждый завершившийся поворот, а опознать его можно только по паре: жест
  добирается ходом `move`, свой поворот — разрешённым промисом `own-quarter`.
  Поворот без пары — средний срез, модель о нём не узнает никогда.

  Счёт ведётся суммами (`ended` против `attributed`), а не парным гашением:
  очередью куба жесты и свои ходы перемешаны, и любой «кто именно закончился»
  на каждый конец поворота путал бы пары. Суммы от перестановки не меняются.
*/

import {
  initialTrainerSession,
  trainerSessionReducer,
  type TrainerEvent,
  type TrainerSession,
} from "./trainerSession";
import type { Move } from "@/lib/cube/moves";

const R: Move = { face: "R", turn: 1 };
const R2: Move = { face: "R", turn: 2 };
const U: Move = { face: "U", turn: 3 };

/** Прогнать события по текущему состоянию. */
function run(state: TrainerSession, events: TrainerEvent[]): TrainerSession {
  return events.reduce(trainerSessionReducer, state);
}

/** Жест: конец поворота, затем ход микрозадачей — так присылает RubiksCube. */
const gesture = (move: Move, generation = 0): TrainerEvent[] => [
  { type: "rotation-end", generation },
  { type: "move", generation, move },
  { type: "check", generation },
];

/** Свой четвертной поворот: конец поворота, затем разрешение нашего промиса. */
const ownQuarter = (generation = 0): TrainerEvent[] => [
  { type: "rotation-end", generation },
  { type: "own-quarter", generation },
  { type: "check", generation },
];

describe("trainerSessionReducer", () => {
  it("starts empty on the first cube", () => {
    expect(initialTrainerSession()).toEqual({
      generation: 0,
      moves: [],
      ended: 0,
      attributed: 0,
      desynced: false,
    });
  });

  it("records a gesture move and stays synced", () => {
    const state = run(initialTrainerSession(), gesture(R));
    expect(state.moves).toEqual([R]);
    expect(state.desynced).toBe(false);
  });

  it("marks a middle-slice turn as desynced: rotation-end without a pair", () => {
    const state = run(initialTrainerSession(), [
      { type: "rotation-end", generation: 0 },
      { type: "check", generation: 0 },
    ]);
    expect(state.desynced).toBe(true);
    expect(state.moves).toEqual([]);
  });

  it("keeps desynced through later moves; only reset clears it", () => {
    const state = run(initialTrainerSession(), [
      { type: "rotation-end", generation: 0 },
      { type: "check", generation: 0 },
      ...gesture(U),
      { type: "reset", generation: 1 },
    ]);
    expect(state.desynced).toBe(false);
    expect(state.moves).toEqual([]);
    expect(state.generation).toBe(1);
  });

  it("attributes a button turn to its own promise, not to a gesture", () => {
    const state = run(initialTrainerSession(), [
      ...ownQuarter(),
      { type: "own-move", generation: 0, move: R },
    ]);
    expect(state.moves).toEqual([R]);
    expect(state.desynced).toBe(false);
  });

  it("attributes a half turn to two quarters and one notation move", () => {
    const state = run(initialTrainerSession(), [
      ...ownQuarter(),
      ...ownQuarter(),
      { type: "own-move", generation: 0, move: R2 },
    ]);
    expect(state.ended).toBe(2);
    expect(state.attributed).toBe(2);
    expect(state.moves).toEqual([R2]);
    expect(state.desynced).toBe(false);
  });

  it("does not report desync while a turn still waits for its pair", () => {
    // Конец поворота уже был, пары ещё нет: проверка до микрозадачи не доходит
    // в жизни, но и на прямом событии check сверять рано — сравнение строгое.
    const state = run(initialTrainerSession(), [{ type: "rotation-end", generation: 0 }]);
    expect(state.desynced).toBe(false);
  });

  it("checks totals, not pairs: a gesture and an own turn finish in any order", () => {
    // Свой поворот поставлен в очередь, за ним в полёте жест. Закончиться они
    // могут в перемешанную картину событий — суммы сходятся при любом порядке.
    const state = run(initialTrainerSession(), [
      { type: "rotation-end", generation: 0 }, // чей — непонятно
      { type: "rotation-end", generation: 0 },
      { type: "move", generation: 0, move: U }, // жест опознан
      { type: "own-quarter", generation: 0 }, // свой опознан
      { type: "check", generation: 0 },
    ]);
    expect(state.desynced).toBe(false);
    expect(state.ended).toBe(2);
    expect(state.attributed).toBe(2);
  });

  it("appends moves in completion order, gesture between own moves", () => {
    const state = run(initialTrainerSession(), [
      ...ownQuarter(),
      { type: "own-move", generation: 0, move: R },
      ...gesture(U),
      ...ownQuarter(),
      { type: "own-move", generation: 0, move: R2 },
    ]);
    expect(state.moves).toEqual([R, U, R2]);
  });

  it("drops events from a previous cube", () => {
    const state = run(initialTrainerSession(), [
      { type: "reset", generation: 1 },
      { type: "rotation-end", generation: 0 },
      { type: "move", generation: 0, move: R },
      { type: "own-quarter", generation: 0 },
      { type: "own-move", generation: 0, move: U },
      { type: "undo", generation: 0 },
      { type: "check", generation: 0 },
    ]);
    expect(state).toEqual({
      generation: 1,
      moves: [],
      ended: 0,
      attributed: 0,
      desynced: false,
    });
  });

  it("undo removes the last move only", () => {
    const state = run(initialTrainerSession(), [
      ...gesture(R),
      ...gesture(U),
      { type: "undo", generation: 0 },
    ]);
    expect(state.moves).toEqual([R]);
    // Отмена не переатрибутит повороты: счётчики идут вперёд.
    expect(state.ended).toBe(2);
    expect(state.attributed).toBe(2);
  });

  it("undo on empty history changes nothing", () => {
    const state = run(initialTrainerSession(), [{ type: "undo", generation: 0 }]);
    expect(state.moves).toEqual([]);
  });

  it("reset returns the session to a solved cube of a new generation", () => {
    const desynced = run(initialTrainerSession(), [
      ...gesture(R2),
      { type: "rotation-end", generation: 0 },
      { type: "check", generation: 0 },
    ]);
    const state = trainerSessionReducer(desynced, { type: "reset", generation: 1 });
    expect(state).toEqual({
      generation: 1,
      moves: [],
      ended: 0,
      attributed: 0,
      desynced: false,
    });
  });
});
