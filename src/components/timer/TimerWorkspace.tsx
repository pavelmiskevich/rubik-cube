"use client";

import { useCallback, useEffect, useReducer, useState } from "react";
import LastSolveActions from "./LastSolveActions";
import ScrambleDisplay from "./ScrambleDisplay";
import SmartTimer from "./SmartTimer";
import {
  initialWorkspaceState,
  workspaceReducer,
  type TimerState,
} from "./workspaceState";
import SolveList from "@/components/solves/SolveList";
import Stat from "@/components/ui/Stat";
import { formatSolveTime } from "@/lib/format";
import type { SolveEntry } from "@/lib/solves";
import { calculateAo5, calculateAo12 } from "@/lib/statistics";

interface TimerWorkspaceProps {
  canSave: boolean;
  /** История из базы: средние считаются с учётом прошлых тренировок. */
  initialSolves?: SolveEntry[];
  /** Урок, который тренируется (`/timer?lesson=`); сборки сохраняются с ним. */
  lessonSlug?: string;
}

/**
 * Весь цикл тренировки на одной странице: скрамбл сверху, таймер в центре,
 * живые средние и последние сборки под ним. Правила переходов живут в
 * workspaceState.ts и покрыты тестами; здесь остаётся только отрисовка.
 */
export default function TimerWorkspace({
  canSave,
  initialSolves = [],
  lessonSlug,
}: TimerWorkspaceProps) {
  const [scramble, setScramble] = useState("");
  const [state, dispatch] = useReducer(
    workspaceReducer,
    initialSolves,
    initialWorkspaceState
  );

  const handleStateChange = useCallback((timerState: TimerState) => {
    // saveSolve читает свой scrambleRef синхронно, ещё до того как это
    // обновление доедет до перерисовки, поэтому сборка записывается со своим
    // скрамблом, а не со следующим.
    dispatch({ type: "timer-state", state: timerState });
  }, []);

  const handleSolve = useCallback((timeMs: number, attempt: number) => {
    dispatch({ type: "solve", timeMs, createdAt: new Date(), attempt });
  }, []);

  const handleSaved = useCallback((attempt: number, id: string) => {
    dispatch({ type: "saved", attempt, id });
  }, []);

  const handleSaveFailed = useCallback((attempt: number) => {
    dispatch({ type: "save-failed", attempt });
  }, []);

  // Во время замера на экране не остаётся ничего, кроме цифр.
  useEffect(() => {
    document.documentElement.dataset.focus = state.focused ? "on" : "off";
    // Погасшая кнопка не должна держать фокус: Enter остановил бы замер и
    // заодно нажал бы невидимое «Удалить».
    const active = document.activeElement;
    if (state.focused && active instanceof HTMLElement && active.closest("[data-chrome]")) {
      active.blur();
    }
    return () => {
      delete document.documentElement.dataset.focus;
    };
  }, [state.focused]);

  const solves = state.solves;
  const last = solves.at(-1);

  return (
    <div className="space-y-8">
      <ScrambleDisplay onChange={setScramble} refreshToken={state.refreshToken} />

      {/* Ворота: обработчик клавиш живёт в SmartTimer, поэтому до первого
          скрамбла его просто нет — а значит, и замер без скрамбла записан
          быть не может. Машина состояний таймера не тронута. */}
      {scramble === "" ? (
        <p
          data-testid="timer-waiting"
          className="flex min-h-[40vh] items-center justify-center text-center text-muted"
        >
          Таймер включится, как только появится скрамбл
        </p>
      ) : (
        <SmartTimer
          scramble={scramble}
          canSave={canSave}
          lessonSlug={lessonSlug}
          onStateChange={handleStateChange}
          onSolve={handleSolve}
          onSaved={handleSaved}
          onSaveFailed={handleSaveFailed}
        />
      )}

      <div data-chrome className="space-y-6">
        {last && (
          // key: другая сборка — другая панель, без чужой ошибки и ожидания.
          <LastSolveActions key={last.key} solve={last} canSave={canSave} dispatch={dispatch} />
        )}

        <div className="grid grid-cols-2 gap-4">
          <Stat label="Ao5" value={formatSolveTime(calculateAo5(solves))} testId="ao5" />
          <Stat label="Ao12" value={formatSolveTime(calculateAo12(solves))} testId="ao12" />
        </div>

        {solves.length > 0 && (
          <div className="rounded-card border bg-surface">
            <h2 className="border-b px-4 py-3 text-sm font-semibold">
              Последние сборки
            </h2>
            <SolveList solves={solves} />
          </div>
        )}
      </div>
    </div>
  );
}
