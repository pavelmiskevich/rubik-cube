"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveSolve } from "@/actions/timer";
import { formatSolveTime } from "@/lib/format";
import type { TimerState } from "./workspaceState";

/*
  Тип живёт в чистом модуле, чтобы тест редьюсера не тянул за собой клиентский
  компонент с JSX. Реэкспорт — чтобы существующие импорты не ломались.
*/
export type { TimerState } from "./workspaceState";

const INITIAL_DISPLAY = formatSolveTime(0);

interface SmartTimerProps {
  /** Scramble recorded alongside the solve; empty when the timer runs standalone. */
  scramble?: string;
  /**
   * Урок, который тренируется, — уходит в saveSolve рядом со скрамблом.
   * Сервер проверяет его сам: неизвестный урок сохранится свободной сборкой.
   */
  lessonSlug?: string;
  /** Solves are only persisted for a signed-in user; used to explain that up front. */
  canSave?: boolean;
  /** Состояние машины таймера — по нему включается режим фокуса. */
  onStateChange?: (state: TimerState) => void;
  /**
   * Завершённая сборка в миллисекундах, до применения штрафов. `attempt` —
   * номер замера в этом таймере: по нему onSaved сообщит, какой сборке
   * достался идентификатор, даже если ответы сервера придут не по порядку.
   */
  onSolve?: (timeMs: number, attempt: number) => void;
  /** Сборка записана в базу; по `id` её правят и удаляют (#122). */
  onSaved?: (attempt: number, id: string) => void;
  /** Записать сборку не удалось: идентификатора у неё не будет. */
  onSaveFailed?: (attempt: number) => void;
}

export default function SmartTimer({
  scramble = "",
  lessonSlug,
  canSave = true,
  onStateChange,
  onSolve,
  onSaved,
  onSaveFailed,
}: SmartTimerProps) {
  const [timerState, setTimerState] = useState<TimerState>("IDLE");
  /*
    Ошибка сохранения привязана к номеру замера (#207): ответ предыдущей
    сборки может прийти, когда следующая уже идёт или записана. Сообщение без
    номера выглядело ошибкой текущей сборки — теперь оно называет свою.
  */
  const [saveError, setSaveError] = useState<{ attempt: number; message: string } | null>(null);
  // Зеркало состояния: обработчик ответа читает текущую ошибку синхронно
  // и не трогает чужую попытку, пока перерисовка в пути.
  const saveErrorRef = useRef(saveError);
  const timeDisplayRef = useRef<HTMLDivElement>(null);

  const stateRef = useRef<TimerState>("IDLE");
  // Read at stop time so a scramble regenerated mid-solve does not rebind the
  // whole stop callback.
  const scrambleRef = useRef(scramble);
  // Урок — так же, через ref: машина состояний и её обработчики не меняются,
  // а сохранение читает урок в тот же момент, что и скрамбл.
  const lessonSlugRef = useRef(lessonSlug);
  const startTimeRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  // Зажатые клавиши: двуручная остановка (KeyB на мс раньше пробела) не
  // должна читаться как новое нажатие пробела из STOPPED (#199).
  const pressedKeysRef = useRef<Set<string>>(new Set());

  // Колбэки держим в ref — так же, как scramble. Сознательно: положи их в
  // зависимости setState и stopTimer, и при каждом рендере родителя
  // пересобрались бы все обработчики, поведение которых закреплено 29 тестами.
  const onStateChangeRef = useRef(onStateChange);
  const onSolveRef = useRef(onSolve);
  const onSavedRef = useRef(onSaved);
  const onSaveFailedRef = useRef(onSaveFailed);
  const attemptRef = useRef(0);

  useEffect(() => {
    scrambleRef.current = scramble;
  }, [scramble]);

  useEffect(() => {
    lessonSlugRef.current = lessonSlug;
  }, [lessonSlug]);

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
    onSolveRef.current = onSolve;
    onSavedRef.current = onSaved;
    onSaveFailedRef.current = onSaveFailed;
  }, [onStateChange, onSolve, onSaved, onSaveFailed]);

  // The running time is written straight to the DOM: re-rendering React 60
  // times a second to move two digits is wasted work.
  const updateDisplay = useCallback((ms: number) => {
    if (timeDisplayRef.current) {
      timeDisplayRef.current.innerText = formatSolveTime(ms);
    }
  }, []);

  // Ошибкой владеет только свой номер замера: поздний ответ чужой сборки его
  // ни ставит, ни снимает (#207).
  const reportSaveError = useCallback((attempt: number, message: string) => {
    saveErrorRef.current = { attempt, message };
    setSaveError(saveErrorRef.current);
  }, []);

  const clearSaveError = useCallback(() => {
    saveErrorRef.current = null;
    setSaveError(null);
  }, []);

  const setState = useCallback((next: TimerState) => {
    stateRef.current = next;
    setTimerState(next);
    onStateChangeRef.current?.(next);
  }, []);

  const arm = useCallback(() => {
    setState("READY");
    clearSaveError();
    updateDisplay(0);
  }, [setState, clearSaveError, updateDisplay]);

  const startTimer = useCallback(() => {
    setState("RUNNING");
    startTimeRef.current = performance.now();

    const loop = () => {
      if (stateRef.current !== "RUNNING") return;
      updateDisplay(performance.now() - startTimeRef.current);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [setState, updateDisplay]);

  const stopTimer = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const elapsed = performance.now() - startTimeRef.current;
    setState("STOPPED");
    updateDisplay(elapsed);

    // До проверки canSave: живые средние нужны и тому, кто не вошёл.
    const attempt = ++attemptRef.current;
    onSolveRef.current?.(Math.round(elapsed), attempt);

    if (!canSave) return;

    // A failed write used to disappear into console.error, leaving the solve
    // silently unrecorded while the UI showed a finished time.
    saveSolve(Math.round(elapsed), scrambleRef.current, lessonSlugRef.current).then(
      (result) => {
        if (result.success) {
          // Успех снимает сообщение, только если оно про эту сборку: поздний
          // успех первой не должен скрывать отказ второй (#207).
          if (saveErrorRef.current?.attempt === attempt) clearSaveError();
          onSavedRef.current?.(attempt, result.id);
          return;
        }
        reportSaveError(attempt, result.error);
        onSaveFailedRef.current?.(attempt);
      },
      (error) => {
        console.error("saveSolve failed", error);
        reportSaveError(attempt, "Не удалось сохранить результат");
        onSaveFailedRef.current?.(attempt);
      }
    );
  }, [canSave, setState, updateDisplay, clearSaveError, reportSaveError]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space") event.preventDefault();
      if (event.repeat) return;

      // «Других зажатых клавиш нет» считаем до добавления текущей: иначе
      // сам Space в множестве никогда не даст пустого набора, и обычный
      // взвод пробелом из чистого состояния сломается.
      const noOtherKeyHeld = pressedKeysRef.current.size === 0;
      pressedKeysRef.current.add(event.code);

      // Взводим и из STOPPED — как в handlePointerDown (#199). В STOPPED клавиша
      // попадает, когда мышь остановила таймер, а её отпускание ушло за пределы
      // таймера и не вернула его в покой: иначе первое нажатие пробела лишь гасит
      // результат (keyup из STOPPED ведёт в IDLE), а человек уже крутит куб.
      // Автоповтор зажатой клавиши отсекается выше, поэтому удержание остановки не
      // взводит новую сборку (#205). Из STOPPED пробел взводит только без других
      // зажатых клавиш: иначе двуручная остановка KeyB+Space стёрла бы результат
      // и запустила ложный замер (#199).
      if (stateRef.current === "IDLE" && event.code === "Space") {
        arm();
      } else if (
        stateRef.current === "STOPPED" &&
        event.code === "Space" &&
        noOtherKeyHeld
      ) {
        arm();
      } else if (stateRef.current === "RUNNING") {
        stopTimer();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      pressedKeysRef.current.delete(event.code);
      if (stateRef.current === "READY" && event.code === "Space") {
        startTimer();
      } else if (stateRef.current === "STOPPED") {
        setState("IDLE");
      }
    };

    const handleBlur = () => {
      pressedKeysRef.current.clear();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [arm, setState, startTimer, stopTimer]);

  const handlePointerDown = (event: React.PointerEvent) => {
    event.preventDefault();
    // STOPPED на нажатии случается только после остановочного клика, чьё
    // отпускание ушло за пределы таймера: до него оно не дошло и таймер не
    // вернулся в покой. Взводим как из IDLE — иначе первый старт, следующий за
    // таким отпусканием, лишь гасит результат, а человек уже крутит куб.
    // Отпускание внутри таймера по-прежнему возвращает STOPPED в IDLE.
    if (stateRef.current === "IDLE" || stateRef.current === "STOPPED") {
      arm();
    } else if (stateRef.current === "RUNNING") {
      stopTimer();
    }
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    event.preventDefault();
    if (stateRef.current === "READY") {
      startTimer();
    } else if (stateRef.current === "STOPPED") {
      setState("IDLE");
    }
  };

  // Sliding off the timer is not a release: starting a solve the user never
  // committed to would cost them the attempt, so an armed timer just disarms.
  const handlePointerLeave = () => {
    if (stateRef.current === "READY") {
      setState("IDLE");
      updateDisplay(0);
    }
  };

  let colorClass = "text-text";
  if (timerState === "READY") colorClass = "text-success";
  else if (timerState === "STOPPED") colorClass = "text-muted";

  return (
    <div
      className="flex flex-col items-center justify-center min-h-[40vh] w-full select-none touch-none"
      data-testid="timer"
      data-state={timerState}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
    >
      <div
        ref={timeDisplayRef}
        data-testid="timer-display"
        className={`font-mono text-8xl font-bold tabular-nums tracking-tighter md:text-9xl ${colorClass}`}
      >
        {INITIAL_DISPLAY}
      </div>
      <p data-chrome className="mt-8 text-sm text-muted">
        Удерживайте пробел или экран для старта. Любая кнопка/тап для остановки.
      </p>
      {!canSave && (
        <p data-chrome className="mt-2 text-sm text-muted">
          Результаты сохраняются только для вошедших пользователей.
        </p>
      )}
      {saveError && (
        <p className="mt-2 text-sm text-danger" role="alert">
          Не записана сборка №{saveError.attempt}: {saveError.message}
        </p>
      )}
    </div>
  );
}
