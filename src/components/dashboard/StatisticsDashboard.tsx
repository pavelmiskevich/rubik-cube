import { editStatsSolve } from "@/actions/stats";
import SolveList from "@/components/solves/SolveList";
import Stat from "@/components/ui/Stat";
import Sparkline from "./Sparkline";
import { averageHint, formatSolveTime } from "@/lib/format";
import type { SolveEntry, SolveSummary } from "@/lib/solves";
import { calculateAo5, calculateAo12, effectiveTime } from "@/lib/statistics";

interface StatisticsDashboardProps {
  /** Chronological order, oldest first — the averages read from the end. */
  solves: SolveEntry[];
  /** По всей истории, а не по выборке; null — база не ответила, плиток нет. */
  summary?: SolveSummary | null;
}

const count = new Intl.NumberFormat("ru-RU");

export default function StatisticsDashboard({ solves, summary = null }: StatisticsDashboardProps) {
  const ao5 = calculateAo5(solves);
  const ao12 = calculateAo12(solves);

  // DNF приходит как Infinity — спарклайн его пропускает, не разрывая линию.
  const progress = solves.map(effectiveTime);
  const hasProgressLine = progress.filter((value) => Number.isFinite(value)).length > 1;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4">
        <Stat
          label="Ao5"
          value={formatSolveTime(ao5)}
          hint={averageHint(solves.length, 5)}
          testId="ao5"
        />
        <Stat
          label="Ao12"
          value={formatSolveTime(ao12)}
          hint={averageHint(solves.length, 12)}
          testId="ao12"
        />
        {summary && (
          <>
            <Stat label="Лучшая" value={formatSolveTime(summary.best)} testId="best" />
            <Stat label="Всего сборок" value={count.format(summary.total)} testId="total" />
          </>
        )}
      </div>

      {hasProgressLine && (
        <div className="rounded-card border bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold">Прогресс</h2>
          <Sparkline values={progress} />
        </div>
      )}

      <div className="rounded-card border bg-surface">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">
          Последние сборки
        </h2>

        {solves.length === 0 ? (
          <p className="px-4 py-6 text-center text-muted">
            Нет данных для отображения
          </p>
        ) : (
          <SolveList solves={solves} editSolveAction={editStatsSolve} />
        )}
      </div>
    </div>
  );
}
