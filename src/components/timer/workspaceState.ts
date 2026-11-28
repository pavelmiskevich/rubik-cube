import { PENALTY_FLAGS, type SolvePenalty } from "@/lib/penalty";
import type { SolveEntry } from "@/lib/solves";

export type TimerState = "IDLE" | "READY" | "RUNNING" | "STOPPED";

/**
 * Сборка на рабочем экране. `key` есть всегда: у сборки из базы это её id, у
 * свежей — номер замера, пока сервер не вернул id (#122).
 */
export interface WorkspaceSolve extends SolveEntry {
  key: string;
  /** Записать не удалось: в базе сборки нет, правится только на экране. */
  unsaved?: boolean;
}

export interface WorkspaceState {
  /** Хронологический порядок: средние читают окно с конца. */
  solves: WorkspaceSolve[];
  /** Меняется — ScrambleDisplay выдаёт новый скрамбл. */
  refreshToken: number;
  /** Во время замера обвязка гаснет. */
  focused: boolean;
}

export type WorkspaceEvent =
  | { type: "timer-state"; state: TimerState }
  /** Момент сборки приходит с событием: редьюсер остаётся чистым. */
  | { type: "solve"; timeMs: number; createdAt: Date; attempt: number }
  /** Сервер записал сборку замера `attempt` под идентификатором `id`. */
  | { type: "saved"; attempt: number; id: string }
  /** Записать сборку замера `attempt` не удалось. */
  | { type: "save-failed"; attempt: number }
  | { type: "penalty"; key: string; penalty: SolvePenalty }
  | { type: "remove"; key: string };

const attemptKey = (attempt: number) => `attempt-${attempt}`;

export function initialWorkspaceState(solves: SolveEntry[]): WorkspaceState {
  return {
    solves: solves.map((solve, index) => ({ ...solve, key: solve.id ?? `initial-${index}` })),
    refreshToken: 0,
    focused: false,
  };
}

/**
 * Переходы состояния рабочего экрана. Вынесено из компонента, чтобы правила —
 * когда гаснет обвязка и когда выдаётся новый скрамбл — проверялись тестом,
 * а не глазами.
 */
export function workspaceReducer(
  state: WorkspaceState,
  event: WorkspaceEvent
): WorkspaceState {
  switch (event.type) {
    case "timer-state":
      return {
        ...state,
        focused: event.state === "RUNNING",
        // Новый скрамбл ровно один раз на остановку: иначе легко собрать один
        // и тот же скрамбл дважды подряд.
        refreshToken:
          event.state === "STOPPED" ? state.refreshToken + 1 : state.refreshToken,
      };
    case "solve":
      return {
        ...state,
        solves: [
          ...state.solves,
          { timeMs: event.timeMs, createdAt: event.createdAt, key: attemptKey(event.attempt) },
        ],
      };
    case "saved":
      // Ключ остаётся прежним: строка списка не перемонтируется.
      return {
        ...state,
        solves: state.solves.map((solve) =>
          solve.key === attemptKey(event.attempt) ? { ...solve, id: event.id } : solve
        ),
      };
    case "save-failed":
      return {
        ...state,
        solves: state.solves.map((solve) =>
          solve.key === attemptKey(event.attempt) ? { ...solve, unsaved: true } : solve
        ),
      };
    case "penalty":
      return {
        ...state,
        solves: state.solves.map((solve) =>
          solve.key === event.key ? { ...solve, ...PENALTY_FLAGS[event.penalty] } : solve
        ),
      };
    case "remove":
      return { ...state, solves: state.solves.filter((solve) => solve.key !== event.key) };
  }
}
