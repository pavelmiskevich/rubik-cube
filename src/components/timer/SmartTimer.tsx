"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveSolve } from "@/actions/timer";
import { formatSolveTime } from "@/lib/format";
import { recordedTimeMs } from "@/lib/statistics";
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
  /*
    #202: указатели, которые сейчас держат таймер. Второе касание в том же
    охвате — продолжение той же руки, а не новая попытка. Множество чистится
    по pointerup/pointercancel на окне: отпускание уходит за пределы таймера
    (#196), и «палец» не должен остаться в нём навсегда. По blur/contextmenu
    оно очищается целиком: после потери фокуса или меню браузер pointerup
    не присылает, а тач каждый раз приносит новый pointerId — утечка одного
    заблокировала бы все касания до перезагрузки страницы.
  */
  const pressedRef = useRef<Set<number>>(new Set());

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
    // WCA 9f1: в историю и в базу уходит записанный результат — усечённый до
    // точности, ровно тот, что показывает экран. Math.round отдавал 10_010,
    // когда на экране ещё стояло 10.00 (#179).
    const recorded = recordedTimeMs(elapsed);
    setState("STOPPED");
    updateDisplay(elapsed);

    // Касание короче сотой — не результат: saveSolve по этой же причине
    // отклоняет recorded <= 0 как «случайное касание» (#179). Отсечка стоит
    // ПОСЛЕ setState/updateDisplay — экран человек уже видел, 0.00 и STOPPED
    // остаются, — но ДО номера замера, истории и базы, чтобы фиктивная
    // 0.00 не портила живые Ao5/Ao12 и не красила сохранение.
    if (recorded <= 0) return;

    // До проверки canSave: живые средние нужны и тому, кто не вошёл.
    const attempt = ++attemptRef.current;
    onSolveRef.current?.(recorded, attempt);

    if (!canSave) return;

    // A failed write used to disappear into console.error, leaving the solve
    // silently unrecorded while the UI showed a finished time.
    saveSolve(recorded, scrambleRef.current, lessonSlugRef.current).then(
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

  // После ухода указателя, отмены жеста или потери фокуса отпускания можно не дождаться.
  const disarm = useCallback(() => {
    if (stateRef.current === "READY") {
      setState("IDLE");
      updateDisplay(0);
    }
  }, [setState, updateDisplay]);

  useEffect(() => {
    /*
      Пробел — штатный способ нажать кнопку или открыть ссылку. Слушатели висят
      на окне и видят каждую клавишу, поэтому здесь отказываемся от события,
      когда его цель — интерактивный элемент: фокус на «Новом скрамбле»,
      переключателе темы или «Выйти» означает, что пробел принадлежит кнопке,
      а не таймеру (#129). Отказ полный, без preventDefault: иначе кнопка ещё
      и не нажималась бы.
    */
    const forAnotherControl = (event: KeyboardEvent) =>
      event.target instanceof Element &&
      event.target.closest("a[href], button, input, select, textarea, [role='button'], [contenteditable='true']") !== null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (forAnotherControl(event)) return;
      const space = event.code === "Space";
      const modified = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
      if (space && stateRef.current === "IDLE" && modified) return;
      if (space) event.preventDefault();
      if (event.repeat) return;

      if (stateRef.current === "IDLE" && space) {
        arm();
      } else if (stateRef.current === "RUNNING") {
        stopTimer();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (forAnotherControl(event)) return;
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
      // #202 + #222: тап снаружи останавливает бег и занимает pressedRef
      // (кроме не-основной кнопки, чьё отпускание может не прийти), чтобы
      // перекрывающийся тап внутри таймера не взвёл новую сборку.
      if (typeof event.button !== "number" || event.button === 0) {
        pressedRef.current.add(event.pointerId);
      }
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

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("pointerdown", handleWindowPointerDown);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("blur", disarm);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("pointerdown", handleWindowPointerDown);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
      window.removeEventListener("blur", disarm);
      clearSwallowClick();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [arm, disarm, setState, startTimer, stopTimer]);

  useEffect(() => {
    const forget = (event: PointerEvent) => pressedRef.current.delete(event.pointerId);
    const clearPressed = () => pressedRef.current.clear();
    window.addEventListener("pointerup", forget);
    window.addEventListener("pointercancel", forget);
    window.addEventListener("blur", clearPressed);
    window.addEventListener("contextmenu", clearPressed);
    return () => {
      window.removeEventListener("pointerup", forget);
      window.removeEventListener("pointercancel", forget);
      window.removeEventListener("blur", clearPressed);
      window.removeEventListener("contextmenu", clearPressed);
    };
  }, []);

  const handlePointerDown = (event: React.PointerEvent) => {
    event.preventDefault();
    // Правый клик не взводит таймер: контекстное меню съедает pointerup,
    // и человек остаётся на зелёных 0.00 (#222). Бег остановит — подсказка
    // обещает «любая кнопка». Проверка — до добавления в pressedRef, чтобы
    // не потерянное отпускание не заблокировало касания навсегда. В браузере
    // button — число всегда; typeof бережёт подменённые события тестов.
    if (typeof event.button === "number" && event.button !== 0) {
      if (stateRef.current === "RUNNING") stopTimer();
      return;
    }
    // #202: второе касание, пока первое ещё на экране, — не начало отдельной
    // попытки. Иначе остановка двумя пальцами с перекрытием взводит таймер
    // вторым пальцем, отпускание первого запускает отсчёт, а второе пишет в
    // базу лишнюю сборку. Реагируем только на первое нажатие в охвате —
    // кроме остановки RUNNING: она срабатывает от любого касания, даже если
    // в pressedRef уже лежит палец (старт пробелом при руке на экране).
    const first = pressedRef.current.size === 0;
    pressedRef.current.add(event.pointerId);
    if (stateRef.current === "RUNNING") {
      stopTimer();
      return;
    }
    if (!first) return;
    // STOPPED на нажатии случается только после остановочного клика, чьё
    // отпускание ушло за пределы таймера: до него оно не дошло и таймер не
    // вернулся в покой. Взводим как из IDLE — иначе первый старт, следующий за
    // таким отпусканием, лишь гасит результат, а человек уже крутит куб.
    // Отпускание внутри таймера по-прежнему возвращает STOPPED в IDLE.
    if (stateRef.current === "IDLE" || stateRef.current === "STOPPED") {
      arm();
    }
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    // Без проверки кнопки: у мышиного аккорда единственный pointerup может
    // прийти с не-основной кнопкой (последней отпущенной), и отсекать его
    // нельзя — старт/покой решит именно этот отпускание.
    event.preventDefault();
    // #202: пока в охвате остаётся хоть один указатель, таймер ждёт — старт
    // и возврат в покой решает отпустить последний.
    pressedRef.current.delete(event.pointerId);
    if (pressedRef.current.size > 0) return;
    if (stateRef.current === "READY") {
      startTimer();
    } else if (stateRef.current === "STOPPED") {
      setState("IDLE");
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
      onPointerLeave={disarm}
      onPointerCancel={disarm}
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
