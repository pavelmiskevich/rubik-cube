/**
 * @jest-environment jsdom
 */

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NotFound from "./not-found";
import ErrorBoundary from "./error";

jest.mock("next/font/local", () => () => ({ variable: "--font-mock" }));
jest.mock("./globals.css", () => ({}));
jest.mock("@/components/Providers", () => ({
  Providers: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("@/components/AppShell", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { metadata } from "./layout";

describe("Служебные страницы (#128)", () => {
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("NotFound рисует заголовок, ссылки и не вкладывает button внутрь a", () => {
    const { container } = render(<NotFound />);

    expect(screen.getByRole("heading", { level: 1, name: "Страница не найдена" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "На главную" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Курс" }).getAttribute("href")).toBe("/learn");
    expect(container.querySelectorAll("a button, button a")).toHaveLength(0);
  });

  it("ErrorBoundary показывает digest из объекта ошибки и не вкладывает button внутрь a", async () => {
    const retry = jest.fn();
    const err = Object.assign(new Error("boom"), { digest: "srv-123" });
    const { container } = render(<ErrorBoundary error={err} retry={retry} />);

    expect(screen.getByText("Код ошибки: srv-123")).toBeTruthy();
    expect(screen.getByRole("link", { name: "На главную" }).getAttribute("href")).toBe("/");
    expect(container.querySelectorAll("a button, button a")).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Попробовать снова" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it.each([null, undefined, "строка", 42, { digest: 123 }, { digest: "" }])(
    "ErrorBoundary безопасно переносит не-Error значение (%p)",
    (value) => {
      render(<ErrorBoundary error={value} retry={jest.fn()} />);

      expect(screen.getByRole("heading", { level: 1, name: "Что-то пошло не так" })).toBeTruthy();
      expect(screen.queryByText(/Код ошибки:/)).toBeNull();
    }
  );

  it("корневой layout не задаёт openGraph.url, чтобы дочерние страницы не наследовали og:url главной", () => {
    expect(metadata.openGraph).toBeDefined();
    expect(metadata.openGraph).not.toHaveProperty("url");
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      locale: "ru_RU",
    });
  });
});
