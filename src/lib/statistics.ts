export interface SolveResult {
  id?: string;
  timeMs: number;
  isDNF?: boolean;
  isPlusTwo?: boolean;
}

/** A DNF has no time, so it sorts above every real result and never survives the trim twice. */
export const DNF = Number.POSITIVE_INFINITY;

const PLUS_TWO_PENALTY_MS = 2000;

/** WCA 9f1/9f2: граница точности — до десяти минут сотые, от десяти минут секунды. */
export const TEN_MINUTES_MS = 10 * 60 * 1000;

/**
 * WCA 9f1/9f2: записанный результат — время, усечённое до точности результата:
 * сотые до десяти минут, целые секунды от десяти минут. Доли ниже точности
 * в официальный результат не входят (A7b2). Усечение, а не округление:
 * округляют только среднее (см. calculateAverage).
 */
export function recordedTimeMs(ms: number): number {
  const unit = ms >= TEN_MINUTES_MS ? 1000 : 10;
  return Math.floor(ms / unit) * unit;
}

/** Result of a solve in milliseconds, penalties applied, or DNF. */
export function effectiveTime(solve: SolveResult): number {
  if (solve.isDNF) return DNF;
  // Штраф ложится до усечения: точность выбирается по итоговому времени —
  // «9:59.99 + 2» есть уже результат десяти минут и больше (9f2).
  return recordedTimeMs(solve.timeMs + (solve.isPlusTwo ? PLUS_TWO_PENALTY_MS : 0));
}

/**
 * WCA average of the last `averageOf` solves: drop the single best and the
 * single worst, then take the mean of the rest — over recorded results
 * (9f1/9f2), not raw milliseconds: five attempts shown as 10.00 must give
 * an Ao5 of 10.00 (#179).
 *
 * `solves` must be in chronological order — the window is taken from the end.
 * Returns null when there are not enough solves yet, and DNF (Infinity) when
 * more than one of the counting solves is a DNF.
 */
export function calculateAverage(solves: SolveResult[], averageOf: number): number | null {
  if (averageOf < 3 || solves.length < averageOf) {
    return null;
  }

  const times = solves.slice(-averageOf).map(effectiveTime);

  // Infinity - Infinity is NaN, so the usual (a - b) comparator is undefined
  // for two DNFs. Compare by ordering instead.
  times.sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));

  const counting = times.slice(1, -1);
  if (counting.includes(DNF)) {
    return DNF;
  }

  const mean = counting.reduce((sum, time) => sum + time, 0) / counting.length;
  // WCA 9f1/9f2: среднее, в отличие от попытки, — округляют: до сотых ниже
  // десяти минут и до секунд от десяти минут (X.50 идёт вверх, в X+1).
  const unit = mean >= TEN_MINUTES_MS ? 1000 : 10;
  return Math.round(mean / unit) * unit;
}

export function calculateAo5(solves: SolveResult[]): number | null {
  return calculateAverage(solves, 5);
}

export function calculateAo12(solves: SolveResult[]): number | null {
  return calculateAverage(solves, 12);
}
