/**
 * Штраф сборки по правилам WCA (#122): +2 и DNF взаимоисключают друг друга,
 * поэтому штраф — одно значение, а не два независимых флага. Общий модуль:
 * серверное действие пишет по нему флаги в базу, таймер — в локальный список.
 */
export type SolvePenalty = "none" | "plusTwo" | "dnf";

export const PENALTY_FLAGS: Record<SolvePenalty, { isPlusTwo: boolean; isDNF: boolean }> = {
  none: { isPlusTwo: false, isDNF: false },
  plusTwo: { isPlusTwo: true, isDNF: false },
  dnf: { isPlusTwo: false, isDNF: true },
};

export function isSolvePenalty(value: unknown): value is SolvePenalty {
  return typeof value === "string" && Object.hasOwn(PENALTY_FLAGS, value);
}

/** Штраф по флагам сборки; DNF старше +2, как в statistics.ts. */
export function penaltyOf(solve: { isPlusTwo?: boolean; isDNF?: boolean }): SolvePenalty {
  if (solve.isDNF) return "dnf";
  return solve.isPlusTwo ? "plusTwo" : "none";
}
