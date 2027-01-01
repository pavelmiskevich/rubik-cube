/**
 * @jest-environment jsdom
 */

/*
  Пустые состояния страницы статистики (#129): призывы «Войти» и «Начать
  тренировку» раньше были `<Button>` внутри `<Link>` — невалидная вложенность
  (WCAG 4.1.2). Страница серверная и асинхронная: вызывается напрямую с
  заменённой сессией и данными; дашборды в этих состояниях не рисуются.
*/

import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { auth } from "@/auth";
import { getSolveLessonSlugsForUser, getSolvesForUser } from "@/lib/solves";

jest.mock("@/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/solves", () => ({
  getSolvesForUser: jest.fn(),
  getSolveSummaryForUser: jest.fn(),
  getSolveLessonSlugsForUser: jest.fn(),
}));
// Дашборды тянут серверные экшены с next/cache, которого в jsdom нет; в этих
// состояниях страницы они не рисуются, а импорт всё равно выполняется.
jest.mock("@/components/dashboard/StatisticsDashboard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("@/components/dashboard/LessonFilter", () => ({
  __esModule: true,
  default: () => null,
}));

import StatsPage from "./page";

const emptySearchParams = () => Promise.resolve({});

describe("Статистика: призывы — стилизованные ссылки, не кнопки в ссылках (#129)", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("гостю — «Войти» ссылкой-кнопкой без вложенного button", async () => {
    jest.mocked(auth).mockResolvedValue(null);

    const tree = await StatsPage({ searchParams: emptySearchParams() });
    const { container } = render(tree as ReactElement);

    const login = screen.getByRole("link", { name: "Войти" });
    expect(login.getAttribute("href")).toBe("/login");
    expect(login.className).toContain("rounded-control");
    expect(container.querySelector("a button")).toBeNull();
  });

  it("вошедшему без сборок — «Начать тренировку» ссылкой-кнопкой без вложенного button", async () => {
    jest.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
    jest.mocked(getSolveLessonSlugsForUser).mockResolvedValue([]);
    jest.mocked(getSolvesForUser).mockResolvedValue([]);

    const tree = await StatsPage({ searchParams: emptySearchParams() });
    const { container } = render(tree as ReactElement);

    const timer = screen.getByRole("link", { name: "Начать тренировку" });
    expect(timer.getAttribute("href")).toBe("/timer");
    expect(timer.className).toContain("rounded-control");
    expect(container.querySelector("a button")).toBeNull();
  });
});
