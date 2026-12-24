"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import RubiksCube, { type RubiksCubeRef } from "@/components/cube/RubiksCube";
import { playSequence, type SliceRotator } from "@/lib/cube/bridge";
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
  жест (мост bridge.ts).

  #132 добавляет то, чего от тренажёра ждут обычно: перемешивание, сброс,
  строку сделанных ходов, отмену последнего хода и признак «собрано». Всё это
  живёт поверх сессии (trainerSession.ts) — модель ходов, которую куб
  пополняет сам: жесты через onMove, собственные повороты — разрешением своих
  промисов. Строка ходов пишется по завершению поворотов, а не по нажатию:
  очередь куба сериализует и жесты, и программные ходы, и порядок завершения —
  единственный порядок, в котором картинка и строка не расходятся.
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

  // Актуальные поколения и ходы для продолжений, просыпающихся после пауз.
  const generationRef = useRef(generation);
  const movesRef = useRef(session.moves);
  useEffect(() => {
    generationRef.current = generation;
    movesRef.current = session.moves;
  });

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
      onMove: (move: Move) => dispatch({ type: "move", generation, move }),
    }),
    [generation]
  );

  // Наш четвертной поворот: после разрешения промиса он опознан (own-quarter).
  const ownRotate = useMemo<SliceRotator>(
    () => (axis, index, direction, duration) =>
      (cubeRef.current?.rotateSlice(axis, index, direction, duration) ?? Promise.resolve()).then(
        () => dispatch({ type: "own-quarter", generation })
      ),
    [generation]
  );

  const turn = (move: Move) => {
    // Куб грузится чанком: до готовности кнопки нет (см. cubeReady), но и здесь
    // проверка на месте — без куба нечего и начинать.
    if (!cubeRef.current) return;
    void playSequence(ownRotate, [move]).then(() =>
      dispatch({ type: "own-move", generation, move })
    );
  };

  const runScramble = async () => {
    if (busy || !cubeRef.current) return;
    const notation = generateScramble(SCRAMBLE_LENGTH);
    setScramble(notation);
    setBusy(true);
    try {
      await sleep(GESTURE_SETTLE_MS);
      for (const move of parseSequence(notation)) {
        // Сброс в середине перемешивания: куб снят, остаток скрамбла не играем.
        if (generationRef.current !== generation || !cubeRef.current) return;
        await playSequence(ownRotate, [move], SCRAMBLE_DURATION);
        dispatch({ type: "own-move", generation, move });
      }
    } finally {
      setBusy(false);
    }
  };

  const undo = () => {
    if (busy || session.desynced || session.moves.length === 0 || !cubeRef.current) return;
    setBusy(true);
    setTimeout(() => {
      void (async () => {
        try {
          const last = movesRef.current[movesRef.current.length - 1];
          if (!last || generationRef.current !== generation || !cubeRef.current) return;
          dispatch({ type: "undo", generation });
          await playSequence(ownRotate, [invertMove(last)]);
        } finally {
          setBusy(false);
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
    setBusy(false);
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
            disabled={!cubeReady}
            onClick={() => turn(control.move)}
          >
            {control.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
