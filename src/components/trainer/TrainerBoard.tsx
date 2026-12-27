"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import RubiksCube, { type RubiksCubeRef } from "@/components/cube/RubiksCube";
import { sliceTurnsForMove, type SliceRotator } from "@/lib/cube/bridge";
import {
  applySequence,
  formatSequence,
  invertMove,
  parseSequence,
  type Face,
  type Move,
} from "@/lib/cube/moves";
import { SOLVED_CUBE } from "@/lib/cube/state";
import { isSolved } from "@/lib/cube/predicates";
import { generateScramble } from "@/lib/scrambler";
import Button from "@/components/ui/Button";
import { initialTrainerSession, trainerSessionReducer } from "./trainerSession";

/*
  Доска тренажёра. Кнопки поворотов пришли из #129: человек без мыши крутит
  грани с клавиатуры, каждая кнопка — четверть оборота той же дорогой, что и
  жест (мост bridge.ts). С #132 там же и горячие клавиши ходов: U/D/L/R/F/B,
  Shift — против часовой.

  #132 добавляет то, чего от тренажёра ждут обычно: перемешивание, сброс,
  строку сделанных ходов, отмену последнего хода и признак «собрано». Всё это
  живёт поверх сессии (trainerSession.ts) — модель ходов, которую куб
  пополняет сам: жесты через onMove, собственные повороты — разрешением своих
  промисов. Строка ходов пишется по завершению поворотов, а не по нажатию:
  очередь куба сериализует и жесты, и программные ходы, и порядок завершения —
  единственный порядок, в котором картинка и строка не расходятся.

  Порядок очередями держится и в гонках (ревью #268): ход ставится в очередь
  куба целиком за один тик (playMove), продолжения снятого сбросом хода
  проверяют поколение куба (ownRotate), а отмена дожидается опустошения
  очереди собственных ходов и блокирует кнопки на время операции.
*/
const FACES: { face: Face; name: string }[] = [
  { face: "U", name: "верхнюю" },
  { face: "D", name: "нижнюю" },
  { face: "L", name: "левую" },
  { face: "R", name: "правую" },
  { face: "F", name: "переднюю" },
  { face: "B", name: "заднюю" },
];

const CONTROLS: { move: Move; label: string; aria: string }[] = FACES.flatMap(
  ({ face, name }) => [
    {
      move: { face, turn: 1 },
      label: face,
      aria: `Повернуть ${name} грань по часовой стрелке (${face})`,
    },
    {
      move: { face, turn: 3 },
      label: `${face}′`,
      aria: `Повернуть ${name} грань против часовой стрелки (${face}′)`,
    },
    {
      move: { face, turn: 2 },
      label: `${face}2`,
      aria: `Повернуть ${name} грань на пол-оборота (${face}2)`,
    },
  ]
);

const SCRAMBLE_LENGTH = 20;
/** Четверть перемешивания: быстрее жеста, но каждый ход ещё различим глазом. */
const SCRAMBLE_DURATION = 150;
/**
 * Пауза перед отменой: жест в полёте (анимация — 300 мс) успевает доиграть и
 * записаться в ходы, и отменяется действительно последний ход, а не тот,
 * что был последним в момент нажатия.
 */
const GESTURE_SETTLE_MS = 450;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Один ход — целиком в очередь куба: все его четверти ставятся синхронно,
 * подряд, до первого await.
 *
 * playSequence ставил бы вторую четверть R2 только после разрешения первой,
 * и в разрыв успевал вклиниться другой ход: куб физически крутил R → U → R,
 * а модель молча писала U → R2 (ревью #268). Очередь куба — FIFO, и кто что
 * поставил раньше, тот и играет; синхронная постановка это и гарантирует.
 */
function playMove(rotate: SliceRotator, move: Move, duration?: number): Promise<unknown> {
  return Promise.all(
    sliceTurnsForMove(move).map((sliceTurn) =>
      rotate(sliceTurn.axis, sliceTurn.index, sliceTurn.direction, duration)
    )
  );
}

/**
 * Горячие клавиши ходов (#132): код физической клавиши, раскладка не важна.
 * Пробела и клавиш прокрутки здесь намеренно нет — обработчик трогает ровно
 * эти шесть кодов, остальное страница получает нетронутым.
 */
const HOTKEY_FACES: Readonly<Record<string, Face>> = Object.freeze({
  KeyU: "U",
  KeyD: "D",
  KeyL: "L",
  KeyR: "R",
  KeyF: "F",
  KeyB: "B",
});

/** Поля и области, где буква — символ текста, а не ход. */
const TEXT_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export default function TrainerBoard() {
  const cubeRef = useRef<RubiksCubeRef | null>(null);
  /*
    Жив ли куб: ref появляется, только WebGL-сцена собрана — CubeCore монтируется
    внутри Canvas, а он поднимается отдельным чанком и не сразу. Пока куба нет,
    кнопки поворотов делали ровно ничего молча (#129 так и оставалось проверено
    только «без ошибок в консоли»). Теперь до готовности они недоступны:
    недоступная кнопка честнее кнопки-пустышки, а тестам и клавиатуре это же
    служит признаком «куб слушает».
  */
  const [cubeReady, setCubeReady] = useState(false);
  const attachCube = useCallback((instance: RubiksCubeRef | null) => {
    cubeRef.current = instance;
    // Снятие (null) состояние не трогает: иначе переприсоединение сцены
    // гоняло бы false → true на каждый рендер.
    if (instance) setCubeReady(true);
  }, []);
  const [session, dispatch] = useReducer(trainerSessionReducer, undefined, initialTrainerSession);
  const [busy, setBusy] = useState(false);
  const [scramble, setScramble] = useState<string | null>(null);

  const { generation } = session;

  /*
    Актуальные поколения и ходы для продолжений, просыпающихся после пауз.
    Поколение дублируется в ref и поднимается синхронно в reset: продолжения
    снятых операций просыпаются микрозадачами сразу после клика, раньше
    пассивных эффектов, и защита по поколению обязана видеть новый номер.
  */
  const generationRef = useRef(generation);
  const movesRef = useRef(session.moves);
  useEffect(() => {
    generationRef.current = generation;
    movesRef.current = session.moves;
  });

  /*
    busy — в ref синхронно с setBusy: клавиатурный обработчик и защита от
    двойного запуска должны видеть состояние в тот же тик, не дожидаясь
    перерисовки.
  */
  const busyRef = useRef(false);
  const markBusy = (value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  };

  // Цепочка последнего запущенного собственного хода: отмена ждёт её, а не
  // наугад выбранную паузу, и берёт из неё сам ход — цепочка разрешается им в
  // той же микрозадачной цепи, что и запись хода, куда коммит React с
  // пассивным эффектом (movesRef) обязать успеть нельзя. Очередь куба FIFO,
  // поэтому более ранние ходы завершаются раньше последнего — ждать хвост
  // значит ждать всю очередь.
  const ownTail = useRef<Promise<Move | undefined>>(Promise.resolve(undefined));
  // Таймер отмены — через ref, чтобы сброс и размонтирование его гасили.
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (undoTimer.current !== null) clearTimeout(undoTimer.current);
    },
    []
  );

  /*
    Обработчики куба стабильны в пределах поколения (требование RubiksCube:
    новый обработчик — новый rotateSlice) и несут своё поколение: события
    снятого сбросом куба редьюсер отбрасывает.
  */
  const handlers = useMemo(
    () => ({
      onRotateEnd: () => {
        dispatch({ type: "rotation-end", generation });
        // Ход по этому повороту придёт микрозадачей; таймер — заведомо после неё.
        setTimeout(() => dispatch({ type: "check", generation }), 0);
      },
      onMove: (move: Move) => {
        // Ход жеста — последний, а цепочка отмены о нём не знает: гасим её,
        // чтобы отмена взяла настоящий конец строки из свежего movesRef.
        ownTail.current = Promise.resolve(undefined);
        dispatch({ type: "move", generation, move });
      },
    }),
    [generation]
  );

  /*
    Наш четвертной поворот: после разрешения промиса он опознан (own-quarter).
    Сброс снимает куб в любой момент, поэтому поколение проверяется дважды —
    до передачи поворота кубу и перед own-quarter: снятое продолжение старого
    R2 не должно ни повернуть новый куб, ни принести в его сессию конец
    поворота, которого тот не делал (иначе свежий куб рождается desynced).
  */
  const ownRotate = useMemo<SliceRotator>(
    () => (axis, index, direction, duration) => {
      const cube = generationRef.current === generation ? cubeRef.current : null;
      if (!cube) return Promise.resolve();
      return cube.rotateSlice(axis, index, direction, duration).then(() => {
        if (generationRef.current === generation) dispatch({ type: "own-quarter", generation });
      });
    },
    [generation]
  );

  const turn = useCallback(
    (move: Move) => {
      // Куб грузится чанком: до готовности кнопки нет (см. cubeReady), но и здесь
      // проверка на месте — без куба нечего и начинать.
      if (!cubeRef.current) return;
      // Хвост для отмены: обе четверти хода и запись хода в строку. Сам ход
      // уходит значением цепочки — отмена прочтёт его в той же микрозадаче,
      // где он записан, не завися от того, успел ли React коммитнуть movesRef.
      ownTail.current = playMove(ownRotate, move).then(() => {
        dispatch({ type: "own-move", generation, move });
        return move;
      });
    },
    [generation, ownRotate]
  );

  /*
    Горячие клавиши ходов (#132): U/D/L/R/F/B по часовой, Shift — против.
    Модификаторы Ctrl/Meta/Alt, автоповтор, поля ввода и кнопки-ссылки в
    фокусе — не ходы; пробел и прокрутка к обработчику не доходят по коду
    клавиши. На busy ход не выполняется — очередь ждёт своя операция.
  */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const face = HOTKEY_FACES[event.code];
      if (!face) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          TEXT_TAGS.has(target.tagName) ||
          target.closest("button, a") !== null)
      ) {
        return;
      }
      if (busyRef.current) return;
      turn(event.shiftKey ? { face, turn: 3 } : { face, turn: 1 });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [turn]);

  const runScramble = async () => {
    if (busyRef.current || !cubeRef.current) return;
    const notation = generateScramble(SCRAMBLE_LENGTH);
    setScramble(notation);
    markBusy(true);
    try {
      await sleep(GESTURE_SETTLE_MS);
      for (const move of parseSequence(notation)) {
        // Сброс в середине перемешивания: куб снят, остаток скрамбла не играем.
        if (generationRef.current !== generation || !cubeRef.current) return;
        await playMove(ownRotate, move, SCRAMBLE_DURATION);
        dispatch({ type: "own-move", generation, move });
        // Последний ход скрамбла — тоже хвост для отмены: иначе после
        // скрамбла цепочка помнила бы ход до него и сняла не тот.
        ownTail.current = Promise.resolve(move);
      }
    } finally {
      // Сброс уже опустил busy у нового куба — старый скрамбл его не трогает,
      // иначе он снял бы busy посреди новой операции.
      if (generationRef.current === generation) markBusy(false);
    }
  };

  const undo = () => {
    if (busy || session.desynced || session.moves.length === 0 || !cubeRef.current) return;
    markBusy(true);
    undoTimer.current = setTimeout(() => {
      void (async () => {
        try {
          // Таймер покрывает жест в полёте (анимация — 300 мс); свои четверти
          // жесту не подчиняются, поэтому ждём ещё и опустошения очереди
          // собственных ходов: R2 длится дольше паузы, и отменять надо ход,
          // уже записанный в строку, а не вчерашний последний. Сам ход берём
          // значением цепочки: когда таймер будится посреди хода, это
          // продолжение просыпается в той же микрозадачной цепи, что и запись
          // хода, — коммита React с пассивным эффектом (movesRef) в неё не
          // поместить. Цепочка молчит после жеста, скрамбла без своих ходов и
          // снятой отмены — тогда берём конец свежего movesRef: в этих случаях
          // незаписанного хода нет.
          const last = (await ownTail.current) ?? movesRef.current[movesRef.current.length - 1];
          if (!last || generationRef.current !== generation || !cubeRef.current) return;
          dispatch({ type: "undo", generation });
          // Ход снят со строки — цепочка его отдала и больше про него молчит,
          // иначе следующая отмена сняла бы его второй раз.
          ownTail.current = Promise.resolve(undefined);
          await playMove(ownRotate, invertMove(last));
        } finally {
          // Как и в скрамбле: busy гасим, только если всё ещё наше поколение.
          if (generationRef.current === generation) markBusy(false);
        }
      })();
    }, GESTURE_SETTLE_MS);
  };

  /*
    Сброс — пересборка куба новым поколением, как «Заново» в уроках: честно
    возвращает в собранное состояние, даже когда модель разошлась и что именно
    на кубе сейчас — неизвестно.
  */
  const reset = () => {
    // Поколение поднимаем синхронно, не дожидаясь эффектов: снятые продолжения
    // просыпаются микрозадачами сразу после клика и обязаны увидеть новый
    // номер — тогда старый ход не крутит новый куб (см. ownRotate).
    generationRef.current = generation + 1;
    if (undoTimer.current !== null) {
      clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
    markBusy(false);
    setScramble(null);
    // Новый куб ещё не собран: кнопки снова ждут, пока сцена не оживёт.
    setCubeReady(false);
    dispatch({ type: "reset", generation: generation + 1 });
  };

  const solved = useMemo(
    () =>
      !session.desynced &&
      session.moves.length > 0 &&
      isSolved(applySequence(SOLVED_CUBE, session.moves)),
    [session.desynced, session.moves]
  );

  const status = session.desynced
    ? "Поворот средним слоем не записывается в ходы: отмена хода и признак «Куб собран» недоступны до сброса."
    : solved
      ? "Куб собран!"
      : "";

  return (
    <div className="space-y-4">
      <div className="h-[600px] w-full overflow-hidden rounded-card border bg-surface">
        <RubiksCube
          key={generation}
          ref={attachCube}
          onRotateEnd={handlers.onRotateEnd}
          onMove={handlers.onMove}
        />
      </div>

      <p
        role="status"
        className={`text-sm font-semibold ${solved ? "text-accent" : "text-muted"}`}
      >
        {status}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="primary"
          onClick={() => void runScramble()}
          disabled={busy || !cubeReady}
        >
          Перемешать
        </Button>
        <Button type="button" variant="secondary" onClick={reset}>
          Сбросить
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={undo}
          disabled={busy || !cubeReady || session.desynced || session.moves.length === 0}
        >
          Отменить ход
        </Button>
      </div>

      {scramble && (
        <p className="text-sm text-muted">
          Скрамбл: <span data-testid="trainer-scramble">{scramble}</span>
        </p>
      )}

      <p className="text-sm">
        Ходы:{" "}
        <span data-testid="trainer-moves" className="break-words">
          {formatSequence(session.moves)}
        </span>
      </p>

      <div role="group" aria-label="Повороты граней" className="flex flex-wrap gap-2">
        {CONTROLS.map((control) => (
          <Button
            key={control.aria}
            type="button"
            variant="secondary"
            aria-label={control.aria}
            className="min-w-[3.5rem] px-2"
            disabled={busy || !cubeReady}
            onClick={() => turn(control.move)}
          >
            {control.label}
          </Button>
        ))}
      </div>

      {/* Подсказка по горячим клавишам (#132). Двойные ходы с клавиатуры
          намеренно не обещаны: их нет — только кнопками. */}
      <p className="text-sm text-muted" data-testid="trainer-hotkeys">
        Ходы с клавиатуры: U, D, L, R, F, B — по часовой стрелке, с Shift — против.
        Пол-оборота — только кнопками.
      </p>
    </div>
  );
}
