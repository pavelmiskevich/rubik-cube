import { calculateAo5, calculateAo12, calculateAverage, DNF, effectiveTime, recordedTimeMs } from "./statistics";
import { formatSolveTime } from "./format";

const times = (...values: number[]) => values.map((timeMs) => ({ timeMs }));

describe("calculateAverage", () => {
  it("returns null until there are enough solves", () => {
    expect(calculateAo5(times(1000))).toBeNull();
    expect(calculateAo5(times(1, 2, 3, 4))).toBeNull();
    expect(calculateAo12(new Array(11).fill({ timeMs: 1000 }))).toBeNull();
  });

  it("returns null for a window too small to trim", () => {
    expect(calculateAverage(times(1000, 2000), 2)).toBeNull();
  });

  it("drops one best and one worst", () => {
    // 9k and 13k are trimmed; (10k + 11k + 12k) / 3
    expect(calculateAo5(times(10000, 12000, 11000, 13000, 9000))).toBe(11000);
  });

  it("uses only the last N solves", () => {
    const solves = times(60000, 60000, 10000, 12000, 11000, 13000, 9000);
    expect(calculateAo5(solves)).toBe(11000);
  });

  it("adds the +2 penalty before ranking", () => {
    // 9000 +2 counts as 11000, so it is neither the best nor the worst.
    const solves = [
      { timeMs: 10000 },
      { timeMs: 12000 },
      { timeMs: 9000, isPlusTwo: true },
      { timeMs: 13000 },
      { timeMs: 9000 },
    ];
    expect(calculateAo5(solves)).toBe(11000);
  });

  it("drops a single DNF as the worst result", () => {
    const solves = [
      { timeMs: 10000 },
      { timeMs: 12000 },
      { timeMs: 11000 },
      { timeMs: 9000, isDNF: true },
      { timeMs: 9000 },
    ];
    expect(calculateAo5(solves)).toBe(11000);
  });

  it("is a DNF once a second DNF counts", () => {
    const solves = [
      { timeMs: 10000 },
      { timeMs: 12000 },
      { timeMs: 11000, isDNF: true },
      { timeMs: 9000, isDNF: true },
      { timeMs: 9000 },
    ];
    expect(calculateAo5(solves)).toBe(DNF);
  });

  it("keeps the finite results in order even when several are DNF", () => {
    // Infinity - Infinity is NaN; a comparator returning it must not be able
    // to shuffle the real times out of place.
    const solves = [
      { timeMs: 8000 },
      { timeMs: 30000, isDNF: true },
      { timeMs: 9000 },
      { timeMs: 40000, isDNF: true },
      { timeMs: 10000 },
      { timeMs: 50000, isDNF: true },
      { timeMs: 11000 },
      { timeMs: 12000 },
      { timeMs: 13000 },
      { timeMs: 14000 },
      { timeMs: 15000 },
      { timeMs: 16000 },
    ];
    expect(calculateAo12(solves)).toBe(DNF);
  });

  it("rounds the mean to the nearest hundredth, as WCA 9f1 requires", () => {
    // Записанные 10.00 / 10.01 / 10.01 -> среднее 10.0067 -> 10.01.
    expect(calculateAo5(times(1, 10_000, 10_010, 10_010, 99_999))).toBe(10_010);
    // Записанные 10.00 / 10.00 / 10.01 -> среднее 10.0033 -> 10.00.
    expect(calculateAo5(times(1, 10_000, 10_000, 10_010, 99_999))).toBe(10_000);
  });
});

describe("записанный результат и точность среднего (WCA 9f1/9f2, #179)", () => {
  it("усекает результат до сотых, пока он короче десяти минут", () => {
    expect(recordedTimeMs(10_009)).toBe(10_000);
    expect(recordedTimeMs(10_019)).toBe(10_010);
    expect(recordedTimeMs(599_999)).toBe(599_990);
  });

  it("усекает результат до секунд, когда он десять минут и больше", () => {
    expect(recordedTimeMs(600_000)).toBe(600_000);
    expect(recordedTimeMs(600_009)).toBe(600_000);
    expect(recordedTimeMs(661_590)).toBe(661_000);
  });

  it("пять показанных 10.00 дают Ao5 10.00, а не 10.01", () => {
    // Сырых миллисекунд в среднем нет: попытка считается записанным значением
    // (9f1) — ровно тем, что человек видит на экране.
    const ao5 = calculateAo5(times(10_009, 10_009, 10_009, 10_009, 10_009));
    expect(ao5).toBe(10_000);
    expect(formatSolveTime(ao5)).toBe("10.00");
  });

  it("штраф +2 ложится на сырое время, итог усекается по своей точности", () => {
    expect(effectiveTime({ timeMs: 10_009, isPlusTwo: true })).toBe(12_000);
    // 9:59.995 + 2 = 10:01.995 — результат стал десятью минутами и больше,
    // значит записывается в секундах (9f2).
    expect(effectiveTime({ timeMs: 599_995, isPlusTwo: true })).toBe(601_000);
  });

  it("среднее от десяти минут округляется до секунд (9f2)", () => {
    // 599.50 / 601.00 / 601.00 -> среднее 600.50 -> X.50 идёт вверх, в X+1.
    expect(calculateAo5(times(100, 599_500, 601_000, 601_000, 700_000))).toBe(601_000);
    // 599.49 / 601.00 / 601.00 -> среднее 600.497 -> X.49 идёт вниз, в X.
    expect(calculateAo5(times(100, 599_490, 601_000, 601_000, 700_000))).toBe(600_000);
  });

  it("точность среднего выбирается по среднему, а не по длиннейшей попытке", () => {
    // После отсечения в окне остаются 10.00 / 600.00 / 600.00, среднее
    // 403.33 с — меньше десяти минут, значит сотые.
    expect(calculateAo5(times(10_000, 10_000, 600_050, 600_060, 600_070))).toBe(403_330);
  });
});

describe("formatSolveTime", () => {
  it("formats sub-minute times as seconds", () => {
    expect(formatSolveTime(11000)).toBe("11.00");
    expect(formatSolveTime(9870)).toBe("9.87");
  });

  it("formats times over a minute with the minute component", () => {
    expect(formatSolveTime(75340)).toBe("1:15.34");
    expect(formatSolveTime(599_999)).toBe("9:59.99");
  });

  it("от десяти минут сотые пропадают: WCA 9f2 пишет результат в секундах", () => {
    expect(formatSolveTime(600_000)).toBe("10:00");
    expect(formatSolveTime(605_000)).toBe("10:05");
    expect(formatSolveTime(659_999)).toBe("10:59");
    expect(formatSolveTime(3_600_000)).toBe("60:00");
  });

  it("renders DNF and missing values", () => {
    expect(formatSolveTime(DNF)).toBe("DNF");
    expect(formatSolveTime(null)).toBe("-");
  });
});
