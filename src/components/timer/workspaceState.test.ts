import {
  initialWorkspaceState,
  workspaceReducer,
  type WorkspaceState,
} from "./workspaceState";

const start = (): WorkspaceState => initialWorkspaceState([]);

describe("состояние рабочего экрана", () => {
  it("начинается без сборок, с погашенным фокусом", () => {
    expect(start()).toEqual({ solves: [], refreshToken: 0, focused: false });
  });

  it("сохраняет переданную историю сборок, ключ — идентификатор из базы", () => {
    const solves = [{ id: "a", timeMs: 12450, createdAt: new Date(1) }];
    expect(initialWorkspaceState(solves).solves).toEqual([{ ...solves[0], key: "a" }]);
  });

  it("включает фокус на старте замера", () => {
    const next = workspaceReducer(start(), { type: "timer-state", state: "RUNNING" });
    expect(next.focused).toBe(true);
  });

  it("гасит фокус на остановке и просит новый скрамбл", () => {
    const next = workspaceReducer(start(), { type: "timer-state", state: "STOPPED" });
    expect(next.focused).toBe(false);
    expect(next.refreshToken).toBe(1);
  });

  it("не просит новый скрамбл, пока сборка не закончилась", () => {
    const ready = workspaceReducer(start(), { type: "timer-state", state: "READY" });
    const running = workspaceReducer(ready, { type: "timer-state", state: "RUNNING" });
    expect(running.refreshToken).toBe(0);
  });

  it("выдаёт ровно один новый скрамбл на каждую остановку", () => {
    let state = start();
    for (let i = 0; i < 3; i++) {
      state = workspaceReducer(state, { type: "timer-state", state: "RUNNING" });
      state = workspaceReducer(state, { type: "timer-state", state: "STOPPED" });
    }
    expect(state.refreshToken).toBe(3);
  });

  it("дописывает сборку в конец — средние читают окно с конца", () => {
    const first = workspaceReducer(start(), { type: "solve", timeMs: 12450, createdAt: new Date(1), attempt: 1 });
    const second = workspaceReducer(first, { type: "solve", timeMs: 9800, createdAt: new Date(2), attempt: 2 });
    expect(second.solves.map((solve) => solve.timeMs)).toEqual([12450, 9800]);
    // Момент приходит с событием: редьюсер сам часов не читает.
    expect(second.solves.map((solve) => solve.createdAt)).toEqual([new Date(1), new Date(2)]);
  });

  it("сборка не трогает ни фокус, ни счётчик скрамбла", () => {
    const next = workspaceReducer(start(), { type: "solve", timeMs: 9800, createdAt: new Date(2), attempt: 2 });
    expect(next.refreshToken).toBe(0);
    expect(next.focused).toBe(false);
  });

  it("не меняет переданное состояние на месте", () => {
    const state = Object.freeze(start());
    expect(() => workspaceReducer(state, { type: "solve", timeMs: 9800, createdAt: new Date(2), attempt: 2 })).not.toThrow();
    expect(state.solves).toHaveLength(0);
  });
});

describe("правка сборок на рабочем экране (#122)", () => {
  /** Две сборки из базы и одна свежая, ещё без идентификатора. */
  function withSolves(): WorkspaceState {
    const state = initialWorkspaceState([
      { id: "a", timeMs: 10_000, createdAt: new Date(1) },
      { id: "b", timeMs: 11_000, createdAt: new Date(2) },
    ]);
    return workspaceReducer(state, {
      type: "solve",
      timeMs: 12_000,
      createdAt: new Date(3),
      attempt: 1,
    });
  }

  it("свежая сборка до ответа сервера — без идентификатора, со своим ключом", () => {
    const fresh = withSolves().solves.at(-1)!;
    expect(fresh.id).toBeUndefined();
    expect(fresh.key).toBe("attempt-1");
  });

  it("идентификатор от сервера достаётся сборке своего замера", () => {
    let state = withSolves();
    state = workspaceReducer(state, { type: "solve", timeMs: 13_000, createdAt: new Date(4), attempt: 2 });
    // Ответ на второй замер пришёл первым.
    state = workspaceReducer(state, { type: "saved", attempt: 2, id: "d" });
    state = workspaceReducer(state, { type: "saved", attempt: 1, id: "c" });

    expect(state.solves.map((solve) => solve.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("незаписанная сборка помечается — ждать идентификатор ей нечего", () => {
    const state = workspaceReducer(withSolves(), { type: "save-failed", attempt: 1 });
    expect(state.solves.map((solve) => solve.unsaved)).toEqual([undefined, undefined, true]);
  });

  it("штраф ставится одной сборке и заменяет прежний", () => {
    let state = workspaceReducer(withSolves(), { type: "penalty", key: "b", penalty: "plusTwo" });
    expect(state.solves[1]).toMatchObject({ isPlusTwo: true, isDNF: false });

    state = workspaceReducer(state, { type: "penalty", key: "b", penalty: "dnf" });
    expect(state.solves[1]).toMatchObject({ isPlusTwo: false, isDNF: true });

    state = workspaceReducer(state, { type: "penalty", key: "b", penalty: "none" });
    expect(state.solves[1]).toMatchObject({ isPlusTwo: false, isDNF: false });
    expect(state.solves[0]).not.toHaveProperty("isDNF");
  });

  it("удалённая сборка уходит из списка, порядок остальных не меняется", () => {
    const state = workspaceReducer(withSolves(), { type: "remove", key: "b" });
    expect(state.solves.map((solve) => solve.key)).toEqual(["a", "attempt-1"]);
  });

  it("правка незнакомой сборки ничего не меняет", () => {
    const state = withSolves();
    expect(workspaceReducer(state, { type: "remove", key: "нет" }).solves).toEqual(state.solves);
    expect(workspaceReducer(state, { type: "saved", attempt: 9, id: "x" }).solves).toEqual(state.solves);
  });
});
