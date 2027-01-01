/**
 * @jest-environment jsdom
 */

/*
  Ссылка-кнопка (#129): там, где кнопка ведёт на страницу, `<Button>` нельзя
  оборачивать в `<Link>` — вложенный `<button>` внутри `<a>` даёт двойной
  таб-стоп и двойную роль у скринридера (WCAG 4.1.2 nested-interactive).
  LinkButton носит те же классы, что Button того же варианта, — вид не
  меняется, а в дереве остаётся одна ссылка.
*/

import { render, screen } from "@testing-library/react";
import Button, { LinkButton, buttonClassName } from "./Button";

/** Классы без disabled-состояний: на ссылке их не за чем проверять. */
const visualClasses = (value: string) =>
  value.split(/\s+/).filter((cls) => cls && !cls.startsWith("disabled:"));

describe("Button и LinkButton: кнопочный стиль без вложенности (#129)", () => {
  it("Button и buttonClassName одного варианта совпадают", () => {
    const { container } = render(<Button variant="secondary">Кнопка</Button>);

    expect(container.firstElementChild!.getAttribute("class")).toBe(
      buttonClassName("secondary")
    );
  });

  it("LinkButton — одна ссылка без вложенной кнопки", () => {
    render(
      <LinkButton href="/timer" variant="secondary">
        Начать тренировку
      </LinkButton>
    );

    const link = screen.getByRole("link", { name: "Начать тренировку" });
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/timer");
    expect(link.querySelector("button")).toBeNull();
  });

  it("LinkButton несёт визуальные классы Button того же варианта", () => {
    const { container } = render(
      <div>
        <Button variant="primary">Кнопка</Button>
        <LinkButton href="/learn">Ссылка</LinkButton>
      </div>
    );

    const [button, link] = Array.from(container.firstElementChild!.children);
    expect(visualClasses(link.className)).toEqual(visualClasses(button.className));
  });

  it("LinkButton принимает дополнительные классы, как Button", () => {
    render(
      <LinkButton href="/learn" className="px-6 py-3 text-base">
        Научиться собирать
      </LinkButton>
    );

    expect(screen.getByRole("link", { name: "Научиться собирать" }).className).toContain(
      "px-6 py-3 text-base"
    );
  });
});
