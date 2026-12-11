"use client";

import { useState } from "react";
import { deleteSolve, setSolvePenalty, type SolveEditResult } from "@/actions/timer";
import SolveEditButtons from "@/components/solves/SolveEditButtons";
import { formatSolveTime } from "@/lib/format";
import { penaltyOf } from "@/lib/penalty";
import type { SolveEdit } from "@/lib/solveEdit";
import { effectiveTime } from "@/lib/statistics";
import type { WorkspaceEvent, WorkspaceSolve } from "./workspaceState";

interface LastSolveActionsProps {
  solve: WorkspaceSolve;
  /** Вошёл ли человек: тогда правка идёт через сервер, иначе — только на экране. */
  canSave: boolean;
  dispatch: (event: WorkspaceEvent) => void;
}

/**
 * «+2», «DNF» и «Удалить» для последней сборки (#122). Сначала сервер, потом
 * экран: если сервер отказал, на экране остаётся то, что лежит в базе. У
 * анонима и у незаписанной сборки базы нет — правка сразу локальная, средние
 * пересчитываются так же.
 *
 * Пробел на этом экране — таймер, а не нажатие кнопки: мышь фокуса кнопкам не
 * отдаёт, а отпускание пробела на кнопке гасится (в Firefox нажатие рождается
 * от keyup, и preventDefault таймера на keydown его не остановит). Клавиатурой
 * кнопки нажимаются через Enter.
 */
export default function LastSolveActions({ solve, canSave, dispatch }: LastSolveActionsProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inDatabase = canSave && !solve.unsaved;
  // Свежая сборка вошедшего ещё не записана — править в базе пока нечего.
  const waiting = inDatabase && solve.id === undefined;
  const penalty = penaltyOf(solve);

  async function run(onServer: (id: string) => Promise<SolveEditResult>, event: WorkspaceEvent) {
    setError(null);
    if (inDatabase) {
      if (solve.id === undefined) return;
      setPending(true);
      try {
        const result = await onServer(solve.id);
        if (!result.success) {
          setError(result.error);
          return;
        }
      } catch (failure) {
        console.error("solve edit failed", failure);
        setError("Не удалось изменить сборку");
        return;
      } finally {
        setPending(false);
      }
    }
    dispatch(event);
  }

  function editSolve(edit: SolveEdit) {
    if (edit === "delete") {
      return run(deleteSolve, { type: "remove", key: solve.key });
    }
    return run((id) => setSolvePenalty(id, edit), { type: "penalty", key: solve.key, penalty: edit });
  }

  return (
    <div
      className="rounded-card border bg-surface p-4"
      data-testid="last-solve"
      onMouseDown={(event) => event.preventDefault()}
      onKeyUp={(event) => {
        if (event.code === "Space") event.preventDefault();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="text-muted">Последняя сборка: </span>
          <span className="font-mono font-semibold tabular-nums">
            {formatSolveTime(effectiveTime(solve))}
          </span>
        </p>
        <SolveEditButtons penalty={penalty} disabled={pending || waiting} onEdit={editSolve} />
      </div>
      {waiting && <p className="mt-2 text-xs text-muted">Сохраняется…</p>}
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
