"use client";

import { useSyncExternalStore } from "react";
import Badge from "@/components/ui/Badge";
import { formatSolveDate, formatSolveTime } from "@/lib/format";
import type { SolveEntry } from "@/lib/solves";
import { effectiveTime } from "@/lib/statistics";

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

/**
 * Последние сборки, свежие сверху. Общая для таймера и статистики, чтобы
 * подпись и разметка времени не расходились между экранами.
 */
export default function SolveList({ solves }: { solves: (SolveEntry & { key?: string })[] }) {
  return (
    <ul data-testid="solve-list">
      {solves
        .map((solve, index) => ({ solve, key: solve.key ?? solve.id ?? `new-${index}` }))
        .reverse()
        .map(({ solve, key }) => (
          <li
            key={key}
            className="flex items-center justify-between border-b px-4 py-2 last:border-b-0"
          >
            <SolveDate at={solve.createdAt} />
            <span className="flex items-center gap-2 font-mono tabular-nums">
              <span className={solve.isDNF ? "text-danger" : undefined}>
                {formatSolveTime(effectiveTime(solve))}
              </span>
              {!solve.isDNF && solve.isPlusTwo && <Badge tone="warning">+2</Badge>}
            </span>
          </li>
        ))}
    </ul>
  );
}
