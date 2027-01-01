import { averageHint, formatSolveDate } from "./format";

describe("подсказка о нехватке сборок", () => {
  it("молчит, когда сборок хватает", () => {
    expect(averageHint(5, 5)).toBeNull();
    expect(averageHint(12, 5)).toBeNull();
  });

  it("считает, сколько осталось до Ao5", () => {
    expect(averageHint(0, 5)).toBe("ещё 5 до Ao5");
    expect(averageHint(4, 5)).toBe("ещё 1 до Ao5");
  });

  it("работает и для Ao12", () => {
    expect(averageHint(7, 12)).toBe("ещё 5 до Ao12");
  });
});

describe("подпись сборки датой и временем", () => {
  // Пояс задан явно: иначе тест зависел бы от часов машины, на которой идёт.
  const zone = "Europe/Moscow";
  const now = new Date("2026-11-28T01:30:00Z"); // 04:30 по Москве

  it("сегодняшнюю — словом «сегодня»", () => {
    expect(formatSolveDate(new Date("2026-11-28T01:22:00Z"), now, zone)).toBe("сегодня, 04:22");
  });

  it("вчерашнюю — словом «вчера»", () => {
    expect(formatSolveDate(new Date("2026-11-27T20:10:00Z"), now, zone)).toBe("вчера, 23:10");
  });

  it.each([
    ["2026-03-29T22:30Z", "2026-03-29T12:00Z", "вчера, 14:00"],
    ["2026-03-29T22:30Z", "2026-03-28T12:00Z", "28 мар., 13:00"],
    ["2026-10-25T22:30Z", "2026-10-24T12:00Z", "вчера, 14:00"],
    ["2026-12-31T23:30Z", "2026-12-31T12:00Z", "вчера, 13:00"],
    ["2028-03-01T00:30Z", "2028-02-29T12:00Z", "вчера, 13:00"],
  ])("календарная дата в Берлине при %s для сборки %s", (current, solve, label) => {
    expect(formatSolveDate(new Date(solve), new Date(current), "Europe/Berlin")).toBe(label);
  });

  it("день считает в поясе зрителя, а не по UTC", () => {
    // В UTC это ещё 27-е, а в Москве уже 28-е.
    expect(formatSolveDate(new Date("2026-11-27T21:05:00Z"), now, zone)).toBe("сегодня, 00:05");
  });

  it("более раннюю — числом и месяцем", () => {
    expect(formatSolveDate(new Date("2026-11-20T09:00:00Z"), now, zone)).toBe("20 нояб., 12:00");
  });

  it("прошлогоднюю — ещё и годом", () => {
    expect(formatSolveDate(new Date("2025-03-05T09:00:00Z"), now, zone)).toBe("5 мар. 2025 г., 12:00");
  });
});
