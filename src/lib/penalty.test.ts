import { PENALTY_FLAGS, isSolvePenalty, penaltyOf } from "./penalty";

describe("штраф сборки", () => {
  it("ни один штраф не ставит +2 и DNF вместе", () => {
    for (const flags of Object.values(PENALTY_FLAGS)) {
      expect(flags.isPlusTwo && flags.isDNF).toBe(false);
    }
  });

  it("флаги и штраф переводятся друг в друга без потерь", () => {
    for (const penalty of ["none", "plusTwo", "dnf"] as const) {
      expect(penaltyOf(PENALTY_FLAGS[penalty])).toBe(penalty);
    }
  });

  it("DNF старше +2, если в старых данных стоят оба", () => {
    expect(penaltyOf({ isPlusTwo: true, isDNF: true })).toBe("dnf");
  });

  it("узнаёт только свои значения", () => {
    expect(isSolvePenalty("plusTwo")).toBe(true);
    for (const bad of ["both", "toString", "", undefined, null, 1]) {
      expect(isSolvePenalty(bad)).toBe(false);
    }
  });
});
