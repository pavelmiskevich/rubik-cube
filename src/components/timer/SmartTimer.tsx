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

      // Пробел с модификатором — системный шорткат (Cmd/Alt+Space), а не
      // намерение стартовать: взведённый таймер зависал на зелёных 0.00 (#222).
      const plainSpace =
        event.code === "Space" && !event.ctrlKey && !event.altKey && !event.metaKey;

      if (stateRef.current === "IDLE" && plainSpace) {
        arm();
      } else if (stateRef.current === "RUNNING") {
        stopTimer();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (stateRef.current === "READY" && event.code === "Space") {
        startTimer();
      } else if (stateRef.current === "STOPPED") {
        setState("IDLE");
      }
    };

    /*
      Перехватчик синтезированного клика от остановочного тапа (#222).
      Остановка происходит на pointerdown, а палец ещё на экране: STOPPED
      раскрывает [data-chrome], и браузер на отпускании синтезирует click
      в точку тапа — именно по оказавшейся под пальцем кнопке. Перехватчик
      одноразовый и снимается сам: по срабатыванию, при следующем
      pointerdown, при отмене того же указателя (pointercancel) и по
      таймауту (если click так и не синтезировался), а также при
      размонтировании — иначе поглощён был бы чужой поздний клик.
    */
    let swallowClick: ((event: MouseEvent) => void) | null = null;
    let swallowTimer: ReturnType<typeof setTimeout> | null = null;
    // Указатель остановочного тапа: его pointercancel значит, что
    // синтезированного клика уже не будет.
    let swallowPointerId: number | null = null;
    const clearSwallowClick = () => {
      if (swallowClick) window.removeEventListener("click", swallowClick, true);
      if (swallowTimer !== null) clearTimeout(swallowTimer);
      swallowClick = null;
      swallowTimer = null;
      swallowPointerId = null;
    };

    // Тап где угодно в окне останавливает бег: на телефоне контейнер —
    // середина экрана, а подсказка обещает «любая кнопка/тап» (#222). Тап
    // внутри контейнера сначала гасит контейнерный обработчик, до сюда
    // состояние доходит уже STOPPED — двойного замера нет.
    const handleWindowPointerDown = (event: PointerEvent) => {
      if (stateRef.current !== "RUNNING") {
        clearSwallowClick();
        return;
      }
      event.preventDefault();
      clearSwallowClick();
      const swallow = (click: MouseEvent) => {
        // detail === 0 — активация с клавиатуры, не синтезированный клик
        // тапа: её перехватчик глушить не должен (#222).
        if (click.detail === 0) return;
        click.preventDefault();
        click.stopPropagation();
        clearSwallowClick();
      };
      swallowClick = swallow;
      swallowPointerId = event.pointerId;
      window.addEventListener("click", swallow, true);
      swallowTimer = setTimeout(clearSwallowClick, 1_000);
      stopTimer();
    };

    // Отменённый указатель не доживает до клика — снимаем перехватчик
    // сразу, иначе он оглушит чужую кнопку на всю секунду (#222).
    const handleWindowPointerCancel = (event: PointerEvent) => {
      if (swallowPointerId !== null && event.pointerId === swallowPointerId) clearSwallowClick();
    };

    // Переключение окна при удержании пробела: отпускание до страницы не
    // дойдёт, READY разоружаем сразу при потере фокуса (#222).
    const handleWindowBlur = () => {
      if (stateRef.current === "READY") setState("IDLE");
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("pointerdown", handleWindowPointerDown);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("pointerdown", handleWindowPointerDown);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      clearSwallowClick();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [arm, setState, startTimer, stopTimer]);

  const disarm = () => {
    if (stateRef.current === "READY") {
      setState("IDLE");
      updateDisplay(0);
    }
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    event.preventDefault();
    // Правый клик не взводит таймер: контекстное меню съедает pointerup,
    // и человек остаётся на зелёных 0.00 (#222). Бег остановит — подсказка
    // обещает «любая кнопка». В браузере button — число всегда; typeof
    // бережёт подменённые события тестов, где кнопки нет вовсе.
    if (typeof event.button === "number" && event.button !== 0) {
      if (stateRef.current === "RUNNING") stopTimer();
      return;
    }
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
    disarm();
  };

  // Системный жест или уведомление отнимают палец у страницы: отпускания не
  // будет никогда, и READY разоружается так же, как при съезде (#222).
  const handlePointerCancel = () => {
    disarm();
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
      onPointerCancel={handlePointerCancel}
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
