/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import CubeBoundary from "./CubeBoundary";

/*
  Куб без WebGL (старое устройство, выключенное ускорение, потерянный
  контекст) бросает наружу из монтирования `<Canvas>` — в R3F v9 ошибка
  пересобирается в рендере и уходит к ближайшей границе. Граница держит
  урок живым: текст и кнопки работают, на месте куба — заглушка.
*/

describe("CubeBoundary", () => {
  function Boom(): never {
    throw new Error("Error creating WebGL context");
  }

  // React печатает схваченную ошибку в console.error — заглушаем, чтобы
  // шум не походил на настоящий сбой.
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("целых детей не трогает", () => {
    render(
      <CubeBoundary>
        <p>живой куб</p>
      </CubeBoundary>
    );
    expect(screen.getByText("живой куб").textContent).toBe("живой куб");
  });

  it("при отказе рисует заглушку с честным текстом вместо детей", () => {
    render(
      <CubeBoundary>
        <Boom />
      </CubeBoundary>
    );
    const message = screen.getByTestId("cube-unavailable");
    expect(message.textContent).toContain("3D-куб недоступен в этом браузере");
    expect(screen.queryByText("живой куб")).toBeNull();
  });
});
