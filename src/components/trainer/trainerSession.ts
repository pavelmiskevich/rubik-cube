/**
 * Сессия тренажёра: что человек сделал с кубом с последнего сброса.
 *
 * Куб сообщает о себе двумя событиями — на конце каждого поворота
 * (`onRotateEnd`) и ходом руки (`onMove`), причём средний срез хода не
 * присылает вовсе: движок не знает `M`, `E`, `S`. Собственные повороты доски —
 * кнопки, скрамбл, отмена — идут через `rotateSlice` и о ходе не сообщают, но
 * доска ставит их сама и ждёт каждый промисом.
 *
 * Атрибуция ведётся суммами, а не парным гашением. Очередь куба перемешивает
 * жесты и свои повороты, и вопрос «чей именно этот конец поворота» на каждый
 * `rotation-end` запутался бы в парах: жест может закончиться раньше своего
 `own-quarter`-соседа и украсть гашение у него. Суммы `ended` и `attributed`
 * от порядка событий не зависят: каждый завершившийся поворот вносит в сумму
 * свой конец, каждый опознанный — своё опознание, кто бы что ни закончил
 * первым.
 *
 * Расхождение — момент, когда опознанных меньше, чем закончившихся: какой-то
 * поворот модель не узнает никогда (средний срез). Оно держится до сброса:
 * отмена хода и признак «собрано» на разошедшейся модели объявляли бы верное
 * неверным. События снятого куба отбрасываются по поколению — сброс
 * пересобирает куб, а поворот, начатый на старом, может доиграть позже.
 */

import type { Move } from "@/lib/cube/moves";

export interface TrainerSession {
  /** Поколение куба; события других поколений отбрасываются. */
  generation: number;
  /** Ходы с последнего сброса, в порядке завершения поворотов. */
  moves: Move[];
  /** Сколько поворотов среза завершилось. */
  ended: number;
  /** Сколько из них опознано: ход рукой или разрешение своего промиса. */
  attributed: number;
  /** Картинка и модель разошлись; лечится только сбросом. */
  desynced: boolean;
}

export type TrainerEvent =
  /** Сброс: куб пересобирается, сессия начинается заново на новом поколении. */
  | { type: "reset"; generation: number }
  /** Конец любого поворота — `onRotateEnd` куба. */
  | { type: "rotation-end"; generation: number }
  /** Ход рукой — `onMove`; средний срез его не присылает. */
  | { type: "move"; generation: number; move: Move }
  /** Разрешился промис одного нашего четвертного поворота. */
  | { type: "own-quarter"; generation: number }
  /** Наш ход доиграл целиком — дозаписать в строку; счётчиков не касается. */
  | { type: "own-move"; generation: number; move: Move }
  /** Отменить последний ход. */
  | { type: "undo"; generation: number }
  /** Сверка сумм; ставится таймером после `rotation-end`, заведомо после
   * микрозадач-пар, но до конца следующего поворота. */
  | { type: "check"; generation: number };

/** Первый куб живёт с нулевым поколением, отдельного сброса для старта не нужно. */
export function initialTrainerSession(): TrainerSession {
  return { generation: 0, moves: [], ended: 0, attributed: 0, desynced: false };
}

export function trainerSessionReducer(state: TrainerSession, event: TrainerEvent): TrainerSession {
  if (event.type === "reset") {
    return { generation: event.generation, moves: [], ended: 0, attributed: 0, desynced: false };
  }

  if (event.generation !== state.generation) return state;

  switch (event.type) {
    case "rotation-end":
      return { ...state, ended: state.ended + 1 };

    case "move":
      return {
        ...state,
        moves: [...state.moves, event.move],
        attributed: state.attributed + 1,
      };

    case "own-quarter":
      return { ...state, attributed: state.attributed + 1 };

    case "own-move":
      return { ...state, moves: [...state.moves, event.move] };

    case "undo":
      return state.moves.length === 0 ? state : { ...state, moves: state.moves.slice(0, -1) };

    case "check":
      return state.ended > state.attributed && !state.desynced
        ? { ...state, desynced: true }
        : state;
  }
}
