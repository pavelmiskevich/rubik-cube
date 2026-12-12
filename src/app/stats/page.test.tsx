/**
 * @jest-environment jsdom
 */

/*
  Сбой чтения списка сборок не должен притворяться пустой историей (#185):
  человек с записями слышал «Пока ни одной сборки», даже когда параллельная
  сводка вернула положительное число. Страница различает эти состояния:
  при сбое говорит о временной недоступности и даёт повторить загрузку,
  при успешном нуле — оставляет приглашение на первую тренировку.
*/

import { render, screen } from "@testing-library/react";

const auth = jest.fn();
const getSolvesForUser = jest.fn();
const getSolveSummaryForUser = jest.fn();
const getSolveLessonSlugsForUser = jest.fn();

jest.mock("@/auth", () => ({ auth: (...args: unknown[]) => auth(...args) }));
jest.mock("@/lib/solves", () => ({
  getSolvesForUser: (...args: unknown[]) => getSolvesForUser(...args),
  getSolveSummaryForUser: (...args: unknown[]) => getSolveSummaryForUser(...args),
  getSolveLessonSlugsForUser: (...args: unknown[]) => getSolveLessonSlugsForUser(...args),
}));
/*
  Дашборд считает средние по statistics.ts и проверяется своими тестами;
  здесь важен только выбор состояния по результатам загрузки. Подмена
  отрезает и тяжёлый импорт серверного действия из дашборда.
*/
jest.mock("@/components/dashboard/StatisticsDashboard", () => ({
  __esModule: true,
  default: () => <div data-testid="statistics-dashboard" />,
}));

import StatsPage from "./page";

async function renderPage(lesson?: string) {
  render(await StatsPage({ searchParams: Promise.resolve(lesson ? { lesson } : {}) }));
}

describe("/stats: сбой чтения истории — не пустая история (#185)", () => {
  beforeEach(() => {
    auth.mockReset().mockResolvedValue({ user: { id: "user-1" } });
    getSolveLessonSlugsForUser.mockReset().mockResolvedValue([]);
    getSolvesForUser.mockReset();
    getSolveSummaryForUser.mockReset();
  });

  it("список не прочитался, сводка успешна — сообщение о недоступности и повтор, а не зов на первую сборку", async () => {
    getSolvesForUser.mockResolvedValue(null);
    getSolveSummaryForUser.mockResolvedValue({ total: 5, best: 9000 });

    await renderPage();

    expect(screen.queryByText("Пока ни одной сборки")).toBeNull();
    expect(screen.getByText("История временно недоступна")).toBeTruthy();
    expect(screen.queryByTestId("statistics-dashboard")).toBeNull();
    expect(screen.getByRole("link", { name: /Повторить загрузку/ })).toBeTruthy();
  });

  it("повтор ведёт на ту же выборку урока", async () => {
    getSolveLessonSlugsForUser.mockResolvedValue(["paired-layers"]);
    getSolvesForUser.mockResolvedValue(null);
    getSolveSummaryForUser.mockResolvedValue({ total: 5, best: 9000 });

    await renderPage("paired-layers");

    expect(screen.getByRole("link", { name: /Повторить загрузку/ }).getAttribute("href")).toBe(
      "/stats?lesson=paired-layers"
    );
  });

  it("успешный запрос с нулём записей — приглашение на первую тренировку остаётся", async () => {
    getSolvesForUser.mockResolvedValue([]);
    getSolveSummaryForUser.mockResolvedValue({ total: 0, best: null });

    await renderPage();

    expect(screen.getByText("Пока ни одной сборки")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Начать тренировку/ })).toBeTruthy();
    expect(screen.queryByText("История временно недоступна")).toBeNull();
  });

  it("история есть — дашборд на месте, пустых блоков нет", async () => {
    getSolvesForUser.mockResolvedValue([
      { id: "a", timeMs: 9000, isDNF: false, isPlusTwo: false, createdAt: new Date(1) },
      { id: "b", timeMs: 9500, isDNF: false, isPlusTwo: false, createdAt: new Date(2) },
    ]);
    getSolveSummaryForUser.mockResolvedValue({ total: 2, best: 9000 });

    await renderPage();

    expect(screen.getByTestId("statistics-dashboard")).toBeTruthy();
    expect(screen.queryByText("Пока ни одной сборки")).toBeNull();
    expect(screen.queryByText("История временно недоступна")).toBeNull();
  });
});
