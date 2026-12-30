/**
 * @jest-environment jsdom
 */

/*
  Две CTA главной страницы (#129): раньше `<Button>` стоял внутри `<Link>` —
  невалидная вложенность `<button>` в `<a>` (WCAG 4.1.2). Теперь ссылки носят
  кнопочный стиль сами: проверяется и отсутствие вложенности, и вид.
*/

import { render, screen } from "@testing-library/react";

// 3D-обёртка для теста не нужна: WebGL в jsdom нет, а проверяем разметку CTA.
jest.mock("@/components/cube/CubeHero", () => ({
  __esModule: true,
  default: () => null,
}));

import Home from "./page";

describe("Главная: CTA — стилизованные ссылки, не кнопки в ссылках (#129)", () => {
  it("в дереве нет ни одной ссылки с кнопкой внутри", () => {
    const { container } = render(<Home />);

    expect(container.querySelector("a button")).toBeNull();
  });

  it("обе CTA — ссылки с href и кнопочным стилем", () => {
    const { container } = render(<Home />);

    const learn = screen.getByRole("link", { name: "Научиться собирать" });
    expect(learn.getAttribute("href")).toBe("/learn");
    expect(learn.className).toContain("rounded-control");
    // Прежний размер крупных CTA сохранён на самой ссылке.
    expect(learn.className).toContain("px-6 py-3 text-base");

    const timer = screen.getByRole("link", { name: "Начать тренировку" });
    expect(timer.getAttribute("href")).toBe("/timer");
    expect(timer.className).toContain("bg-surface-2");

    expect(container.querySelectorAll("a button")).toHaveLength(0);
  });
});
