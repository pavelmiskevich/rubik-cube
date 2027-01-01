/**
 * @jest-environment jsdom
 */

/*
  Сбой чтения списка сборок не должен притворяться пустой историей (#185):
  человек с записями слышал «Пока ни одной сборки», даже когда параллельная
  сводка вернула положительное число. Страница различает эти состояния:
  при сбое говорит о временной недоступности и даёт повторить загрузку,
  при успешном нуле — оставляет приглашение на первую тренировку. Тем же
  приёмом отделяется сбой чтения уроков: при ?lesson= он не подменяется
  «всеми сборками», а повтор повсюду сохраняет урок из адреса.

  Второй блок (#129): призывы «Войти» и «Начать тренировку» — стилизованные
  ссылки (`LinkButton`), без вложенного `<button>` внутри `<a>` (WCAG 4.1.2).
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
jest.mock("@/components/dashboard/LessonFilter", () => ({
  __esModule: true,
  default: () => null,
}));

import StatsPage from "./page";

async function renderPage(lesson?: string) {
  return render(await StatsPage({ searchParams: Promise.resolve(lesson ? { lesson } : {}) }));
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

    const retry = screen.getByRole("link", { name: /Повторить загрузку/ });
    expect(retry.getAttribute("href")).toBe("/stats?lesson=paired-layers");
    // <button> внутри <a> — невалидная разметка и двойной таб-стоп (WCAG 4.1.2).
    expect(retry.querySelector("button")).toBeNull();
  });

  it("отказали все три чтения — повтор сохраняет урок из адреса (#185)", async () => {
    // Тот сценарий, что не ловили предыдущие тесты: отказывает и чтение
    // уроков, поэтому выбор из базы пуст — а ссылка повтора обязана вести
    // обратно на запрошенный урок, а не сбрасывать в «все сборки».
    getSolveLessonSlugsForUser.mockResolvedValue(null);
    getSolvesForUser.mockResolvedValue(null);
    getSolveSummaryForUser.mockResolvedValue(null);

    await renderPage("paired-layers");

    expect(screen.getByText("Статистика по уроку временно недоступна")).toBeTruthy();
    const retry = screen.getByRole("link", { name: /Повторить загрузку/ });
    expect(retry.getAttribute("href")).toBe("/stats?lesson=paired-layers");
    expect(retry.querySelector("button")).toBeNull();
  });

  it("отказало только чтение уроков — недоступность, а не молчаливые «все сборки» (#185)", async () => {
    // Список сборок и сводка прочитались: без правки страница показала бы
    // общую статистику вместо статистики запрошенного урока, без
    // единого предупреждения.
    getSolveLessonSlugsForUser.mockResolvedValue(null);
    getSolvesForUser.mockResolvedValue([
      { id: "a", timeMs: 9000, isDNF: false, isPlusTwo: false, createdAt: new Date(1) },
    ]);
    getSolveSummaryForUser.mockResolvedValue({ total: 1, best: 9000 });

    await renderPage("paired-layers");

    expect(screen.getByText("Статистика по уроку временно недоступна")).toBeTruthy();
    expect(screen.queryByTestId("statistics-dashboard")).toBeNull();
    expect(
      screen.getByRole("link", { name: /Повторить загрузку/ }).getAttribute("href")
    ).toBe("/stats?lesson=paired-layers");
  });

  it("чтение уроков отказало без ?lesson= — общая статистика на месте, просто без фильтра", async () => {
    // «Все сборки» — ровно то, что запрошено адресом без урока; сбой
    // выбора фильтров не должен уводить экран в недоступность.
    getSolveLessonSlugsForUser.mockResolvedValue(null);
    getSolvesForUser.mockResolvedValue([
      { id: "a", timeMs: 9000, isDNF: false, isPlusTwo: false, createdAt: new Date(1) },
    ]);
    getSolveSummaryForUser.mockResolvedValue({ total: 1, best: 9000 });

    await renderPage();

    expect(screen.getByTestId("statistics-dashboard")).toBeTruthy();
    expect(screen.queryByText(/временно недоступна/)).toBeNull();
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

describe("Статистика: призывы — стилизованные ссылки, не кнопки в ссылках (#129)", () => {
  beforeEach(() => {
    auth.mockReset();
    getSolveLessonSlugsForUser.mockReset();
    getSolvesForUser.mockReset();
    getSolveSummaryForUser.mockReset();
  });

  it("гостю — «Войти» ссылкой-кнопкой без вложенного button", async () => {
    auth.mockResolvedValue(null);

    const { container } = await renderPage();

    const login = screen.getByRole("link", { name: "Войти" });
    expect(login.getAttribute("href")).toBe("/login");
    expect(login.className).toContain("rounded-control");
    expect(container.querySelector("a button")).toBeNull();
  });

  it("вошедшему без сборок — «Начать тренировку» ссылкой-кнопкой без вложенного button", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    getSolveLessonSlugsForUser.mockResolvedValue([]);
    getSolvesForUser.mockResolvedValue([]);

    const { container } = await renderPage();

    const timer = screen.getByRole("link", { name: "Начать тренировку" });
    expect(timer.getAttribute("href")).toBe("/timer");
    expect(timer.className).toContain("rounded-control");
    expect(container.querySelector("a button")).toBeNull();
  });
});
