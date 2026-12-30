"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import CaseDiagram from "./CaseDiagram";
import LessonCube from "./LessonCube";
import TryPanel from "./TryPanel";
import { isLessonCompleted, isTryStepCounted } from "./completion";
import { useLessonProgress } from "./useLessonProgress";
import { useTrySession } from "./useTrySession";
import {
  initialPlayerState,
  isFinished,
  playerReducer,
  type Speed,
} from "./playerState";
import type { RubiksCubeRef } from "@/components/cube/RubiksCube";
import type { Lesson } from "@/content/lessons";
import type { ProgressEntry } from "@/lib/lessonProgress";
import { goalLabel } from "@/content/lessons";
import { applyNotation, formatMove, invertMove, parseSequence } from "@/lib/cube/moves";
import { playSequence, sliceTurnsForMove } from "@/lib/cube/bridge";

/** Длительность одного хода на обычной скорости. */
const BASE_DURATION = 320;
/** Почти мгновенно: расстановка стартовой позиции и режим reduced-motion. */
const INSTANT = 1;

const SPEEDS: readonly { value: Speed; label: string }[] = [
  { value: 0.5, label: "0,5×" },
  { value: 1, label: "1×" },
  { value: 2, label: "2×" },
];

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  return reduced;
}

/**
 * Урок в режиме «Посмотреть»: куб проигрывает алгоритм шага, человек повторяет
 * на своём.
 *
 * Состояние живёт в playerState.ts и закрыто тестами. Здесь остаётся
 * единственная нетривиальная вещь — синхронизация картинки с этим состоянием.
 *
 * Правило простое: `appliedRef` помнит, сколько ходов уже показано кубом, и
 * эффект доводит картинку до `moveIndex` ровно по одному ходу, вперёд или
 * назад. Шаг назад проигрывает обратный ход, а не перематывает с начала.
 * Пересборка (повтор, смена шага) идёт через `key` на кубе: он размонтируется
 * и собирается заново, поэтому никакого накопления расхождений не существует
 * в принципе.
 */
export default function LessonPlayer({
  lesson,
  signedIn = false,
  initialProgress = null,
}: {
  lesson: Lesson;
  /** Вошёл — прогресс в базе, не вошёл — в localStorage. */
  signedIn?: boolean;
  /** Прогресс из базы для вошедшего. */
  initialProgress?: ProgressEntry | null;
}) {
  /*
    Куб живёт в состоянии, а не в ref, и это не стилистика.

    Он приезжает отдельным чанком уже после первой отрисовки. Пока он лежал в
    ref, эффект со стартовой позицией успевал отработать по пустому месту и
    молча ничего не делал: урок открывался на собранном кубе вместо позиции
    шага. В состоянии такого не бывает — пока ноды нет, эффекту нечего делать,
    а её появление само его будит.
  */
  const [cube, setCube] = useState<RubiksCubeRef | null>(null);
  /** Сколько ходов алгоритма уже показано кубом. */
  const appliedRef = useRef(0);
  /** Пока идёт анимация, второй ход не начинаем. */
  const busyRef = useRef(false);
  /**
   * Номер собранного куба. Ход, начатый на прежнем кубе, новому не засчитывается.
   *
   * Отменять начатый ход по cleanup эффекта нельзя (#136): эффект пересоздаётся
   * от паузы, шага назад и смены скорости, а ход к этому времени уже идёт на
   * кубе. Брошенный посреди анимации, он оставлял `busyRef` поднятым навсегда,
   * а `appliedRef` — на ход позади картинки, и проигрыватель замирал. Поэтому
   * начатый ход всегда доигрывается и засчитывается, а бросается только тогда,
   * когда куба, на котором он шёл, больше нет.
   */
  const cubeGenerationRef = useRef(0);
  /** Меняется после каждой доигранной анимации и будит эффект синхронизации. */
  const [syncTick, setSyncTick] = useState(0);

  const firstStep = lesson.steps[0];
  const [state, dispatch] = useReducer(
    playerReducer,
    parseSequence(firstStep.algorithm).length,
    initialPlayerState
  );

  const step = lesson.steps[state.stepIndex] ?? firstStep;
  const moves = useMemo(() => parseSequence(step.algorithm), [step.algorithm]);
  const setupMoves = useMemo(() => parseSequence(step.setup), [step.setup]);

  // Режим «Попробовать»: человек крутит сам, урок проверяет — см. useTrySession.
  const [mode, setMode] = useState<"watch" | "try">("watch");
  const trying = useTrySession(step, state.resetToken, mode === "try");
  // Смена режима начинает шаг заново: куб, накрученный в одном режиме, в другом ничего не значит.
  const switchMode = (next: "watch" | "try") => {
    if (next === mode) return;
    setMode(next);
    dispatch({ type: "restart" });
  };

  const reducedMotion = usePrefersReducedMotion();
  const duration = reducedMotion ? INSTANT : BASE_DURATION / state.speed;

  // Куб пересобран: ставим стартовую позицию шага мгновенно, чтобы урок
  // начинался с позиции, а не с её проигрывания.
  useEffect(() => {
    appliedRef.current = 0;
    busyRef.current = false;
    cubeGenerationRef.current += 1;
    if (!cube) return;

    let cancelled = false;
    busyRef.current = true;
    void playSequence(
      (axis, index, direction) => cube.rotateSlice(axis, index, direction, INSTANT),
      setupMoves
    ).then(() => {
      if (cancelled) return;
      busyRef.current = false;
      setSyncTick((tick) => tick + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [cube, state.resetToken, setupMoves]);

  // Доводим картинку до moveIndex ровно по одному ходу.
  useEffect(() => {
    if (!cube || busyRef.current) return;

    if (state.moveIndex === appliedRef.current) {
      if (state.playing && state.moveIndex < state.totalMoves) {
        dispatch({ type: "forward" });
      }
      return;
    }

    const forward = state.moveIndex > appliedRef.current;
    const move = forward
      ? moves[appliedRef.current]
      : invertMove(moves[appliedRef.current - 1]);
    if (!move) return;

    busyRef.current = true;
    const generation = cubeGenerationRef.current;
    const stale = () => cubeGenerationRef.current !== generation;

    // Без cleanup: ход доигрывается при любых нажатиях, пока жив его куб, —
    // см. cubeGenerationRef. Двойной ход тоже не обрывается между четвертями.
    void (async () => {
      for (const turn of sliceTurnsForMove(move)) {
        await cube.rotateSlice(turn.axis, turn.index, turn.direction, duration);
        if (stale()) return;
      }
      appliedRef.current += forward ? 1 : -1;
      busyRef.current = false;
      setSyncTick((tick) => tick + 1);
    })();
  }, [cube, state.moveIndex, state.playing, state.totalMoves, moves, duration, syncTick]);

  const finished = isFinished(state);

  const selectStep = (index: number) => {
    dispatch({
      type: "select-step",
      stepIndex: index,
      totalMoves: parseSequence(lesson.steps[index].algorithm).length,
    });
  };

  // Тренировка одного случая из списка: сразу на куб, сразу в «Попробовать».
  // Куб на телефоне выше списка — прокручиваем к нему, иначе нажатие
  // выглядело бы так, будто ничего не произошло.
  const cubeAreaRef = useRef<HTMLDivElement>(null);
  const trainStep = (index: number) => {
    setMode("try");
    selectStep(index);
    cubeAreaRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  };

  // Схема верха — с позиции начала шага, той же, что ставится на куб.
  const startState = useMemo(() => applyNotation(step.setup), [step.setup]);

  // Прогресс: возвращает к шагу, где человек остановился, и запоминает новые.
  // Когда урок пройден — в обоих режимах, — решает completion.ts.
  const progress = useLessonProgress({
    slug: lesson.slug,
    signedIn,
    initial: initialProgress,
    stepIndex: state.stepIndex,
    completed: isLessonCompleted({
      stepIndex: state.stepIndex,
      stepCount: lesson.steps.length,
      mode,
      watchFinished: finished,
      tryCounted: isTryStepCounted(trying.assessment, trying.desynced),
    }),
    onResume: selectStep,
  });

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{lesson.title}</h1>
        {progress.completed && (
          <p data-testid="lesson-completed">
            <Badge tone="warning">Урок пройден</Badge>
          </p>
        )}
        {/*
          Запись вошедшего не дошла до аккаунта (#181): говорим об этом прямо и
          даём повторить без повторного прохождения. Занятию не мешает.
        */}
        {progress.saveFailed && (
          <div
            className="flex flex-wrap items-center gap-3"
            data-testid="lesson-save-failed"
          >
            <p className="text-sm text-danger" role="alert">
              Прогресс аккаунта не сохранён.
            </p>
            {/* Пока повтор в полёте, кнопка не нажимаема: серия кликов
                жрёт лимит частоты, а второй запрос тому же не нужен. */}
            <Button
              variant="secondary"
              disabled={progress.saving}
              onClick={progress.retrySave}
            >
              Сохранить ещё раз
            </Button>
          </div>
        )}
        <p className="max-w-2xl text-muted">{lesson.summary}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div ref={cubeAreaRef} className="min-w-0 scroll-mt-4 space-y-4">
          {/* key — пересборка куба: размонтировали, собрали заново, расхождению неоткуда взяться. */}
          <LessonCube
            key={state.resetToken}
            onCube={setCube}
            onMove={trying.handlers?.onMove}
            onRotateEnd={trying.handlers?.onRotateEnd}
            layerTurnEnabled={mode === "try"}
          />

          {/* Не атрибут hidden: класс flex перебил бы его своим display. */}
          <div className={mode === "try" ? "hidden" : "flex flex-wrap items-center gap-2"}>
            <Button
              onClick={() => dispatch({ type: state.playing ? "pause" : "play" })}
            >
              {state.playing ? "Пауза" : finished ? "Ещё раз" : "Играть"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => dispatch({ type: "back" })}
              disabled={state.moveIndex === 0}
            >
              Шаг назад
            </Button>
            <Button
              variant="secondary"
              onClick={() => dispatch({ type: "forward" })}
              disabled={finished}
            >
              Шаг вперёд
            </Button>
            <Button variant="ghost" onClick={() => dispatch({ type: "restart" })}>
              Сначала
            </Button>

            <span className="ml-auto flex items-center gap-1">
              <span className="text-sm text-muted">Скорость</span>
              {SPEEDS.map((speed) => (
                <Button
                  key={speed.value}
                  variant={state.speed === speed.value ? "primary" : "ghost"}
                  onClick={() => dispatch({ type: "speed", speed: speed.value })}
                  aria-pressed={state.speed === speed.value}
                >
                  {speed.label}
                </Button>
              ))}
            </span>
          </div>

          <p className="text-sm text-muted" hidden={mode === "try"}>
            Ход {state.moveIndex} из {state.totalMoves}
            {reducedMotion && " · анимация выключена в настройках системы"}
          </p>

          {mode === "try" && (
            <TryPanel
              key={`try-${state.resetToken}`}
              assessment={trying.assessment}
              desynced={trying.desynced}
              moveCount={trying.moveCount}
              onReset={() => dispatch({ type: "restart" })}
              onNextStep={
                state.stepIndex + 1 < lesson.steps.length
                  ? () => selectStep(state.stepIndex + 1)
                  : undefined
              }
            />
          )}
        </div>

        <div className="space-y-4">
          <div
            className="flex gap-2"
            role="group"
            aria-label="Режим урока"
          >
            {(["watch", "try"] as const).map((value) => (
              <Button
                key={value}
                variant={mode === value ? "primary" : "secondary"}
                aria-pressed={mode === value}
                onClick={() => switchMode(value)}
              >
                {value === "watch" ? "Посмотреть" : "Попробовать"}
              </Button>
            ))}
          </div>

          <Card>
            <h2 className="font-semibold">{step.title}</h2>
            {lesson.diagram && (
              <div className="mt-3 flex justify-center">
                <CaseDiagram state={startState} kind={lesson.diagram} />
              </div>
            )}
            <p className="mt-2 text-sm text-muted">{step.explanation}</p>

            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted">Алгоритм</dt>
                <dd className="font-mono">
                  {moves.map((move, index) => (
                    <span
                      key={`${index}-${formatMove(move)}`}
                      className={
                        index < (mode === "try" ? trying.assessment.progress : state.moveIndex) ? "text-muted" : "font-semibold text-text"
                      }
                    >
                      {formatMove(move)}
                      {index < moves.length - 1 ? " " : ""}
                    </span>
                  ))}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted">Цель шага</dt>
                <dd>
                  <Badge>{goalLabel(step.goal)}</Badge>
                </dd>
              </div>
            </dl>
          </Card>

          {/*
            Главная кнопка шага — прямой потомок li: по ней шаг ищет сквозной
            тест. «Попробовать» вложена глубже и в его выборку не попадает.
          */}
          <ol className="space-y-1" aria-label="Шаги урока">
            {lesson.steps.map((lessonStep, index) => (
              <li
                key={lessonStep.id}
                className={`rounded-control ${index === state.stepIndex ? "border bg-surface-2" : ""}`}
              >
                <button
                  onClick={() => selectStep(index)}
                  aria-current={index === state.stepIndex ? "step" : undefined}
                  className={`w-full px-3 pt-2 text-left text-sm ${
                    index === state.stepIndex ? "font-semibold" : "text-muted hover:text-text"
                  }`}
                >
                  {index + 1}. {lessonStep.title}
                </button>
                <div className="flex items-center justify-between gap-2 px-3 pb-2">
                  <span className="min-w-0 break-words font-mono text-xs text-muted">
                    {lessonStep.algorithm}
                  </span>
                  <button
                    onClick={() => trainStep(index)}
                    /*
                      Голый текст по 12 px — область нажатия 16 px по высоте,
                      на телефоне мимо (#129). Отступы доводят её до 24×24,
                      минимум из требований доступности для мелких целей.
                    */
                    className="shrink-0 min-h-[1.5rem] px-1.5 py-1 text-xs font-semibold text-accent-text hover:underline"
                    aria-label={`Попробовать шаг ${index + 1}: ${lessonStep.title}`}
                  >
                    Попробовать
                  </button>
                </div>
              </li>
            ))}
          </ol>

          {lesson.practice && (
            <Card>
              <h2 className="font-semibold">На таймере</h2>
              <p className="mt-2 text-sm text-muted">{lesson.practice}</p>
              <p className="mt-3 text-sm">
                <Link
                  href={`/timer?lesson=${encodeURIComponent(lesson.slug)}`}
                  className="font-semibold text-accent-text"
                  data-testid="practice-timer-link"
                >
                  Замерить на таймере →
                </Link>
              </p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
