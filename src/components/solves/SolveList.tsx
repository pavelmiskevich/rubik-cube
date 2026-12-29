"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import type { SolveEditResult } from "@/actions/timer";
import Badge from "@/components/ui/Badge";
import { formatSolveDate, formatSolveTime } from "@/lib/format";
import { penaltyOf, type SolvePenalty } from "@/lib/penalty";
import type { SolveEdit } from "@/lib/solveEdit";
import type { SolveEntry } from "@/lib/solves";
import { effectiveTime } from "@/lib/statistics";
import SolveEditButtons from "./SolveEditButtons";

const noSubscription = () => () => {};

/**
 * true только в браузере. Дату подписывает браузер, в поясе зрителя: на
 * сервере пояс чужой, и подпись не сошлась бы с гидрацией. Поэтому сервер
 * отдаёт пустую подпись, а браузер заполняет её сразу после гидрации.
 */
function useInBrowser(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false
  );
}

function SolveDate({ at }: { at: Date }) {
  const inBrowser = useInBrowser();
  return (
    <time dateTime={at.toISOString()} className="text-sm text-muted">
      {inBrowser ? formatSolveDate(at, new Date()) : ""}
    </time>
  );
}

type EditSolveAction = (id: string, edit: SolveEdit) => Promise<SolveEditResult>;

function StatsSolveActions({
  id,
  penalty,
  editSolveAction,
}: {
  id: string;
  penalty: SolvePenalty;
  editSolveAction: EditSolveAction;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function editSolve(edit: SolveEdit) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await editSolveAction(id, edit);
        if (!result.success) setError(result.error);
      } catch {
        setError("Не удалось изменить сборку");
      }
    });
  }

  return (
    <div>
      <SolveEditButtons penalty={penalty} disabled={pending} onEdit={editSolve} />
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">{error}</p>
      )}
    </div>
  );
}

interface SolveListProps {
  /**
   * `unsaved` — сборка таймера, которую не удалось записать (#207): без метки
   * в списке не видно, какая попытка потеряна, когда отказ пришёл позже.
   */
  solves: (SolveEntry & { key?: string; unsaved?: boolean })[];
  editSolveAction?: EditSolveAction;
}

/**
 * Последние сборки, свежие сверху. Общая для таймера и статистики, чтобы
 * подпись и разметка времени не расходились между экранами.
 */
export default function SolveList({ solves, editSolveAction }: SolveListProps) {
  return (
    <ul data-testid="solve-list">
      {solves
        .map((solve, index) => ({ solve, key: solve.key ?? solve.id ?? `new-${index}` }))
        .reverse()
        .map(({ solve, key }) => (
          <li
            key={key}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 last:border-b-0"
          >
            <SolveDate at={solve.createdAt} />
            <span className="ml-auto flex items-center gap-2 font-mono tabular-nums">
              <span className={solve.isDNF ? "text-danger" : undefined}>
                {formatSolveTime(effectiveTime(solve))}
              </span>
              {!solve.isDNF && solve.isPlusTwo && <Badge tone="warning">+2</Badge>}
              {solve.unsaved && <Badge tone="danger">не записана</Badge>}
            </span>
            {editSolveAction && solve.id && (
              <StatsSolveActions
                id={solve.id}
                penalty={penaltyOf(solve)}
                editSolveAction={editSolveAction}
              />
            )}
          </li>
        ))}
    </ul>
  );
}
