/**
 * @jest-environment jsdom
 */

/*
  Экран показывает скрамбл, который считает фоновый поток, — асинхронно и не
  всегда успешно. Хук подменён (поток под Jest не грузится — import.meta),
  проверяется контракт экрана по трём состояниям потока: ожидание, готовый
  текст, отказ. Плюс то, что экран должен докладывать скрамбл родителю ровно
  один раз — на этом живёт запись сборки со своим скрамблом.
*/

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ScrambleDisplay from "./ScrambleDisplay";

jest.mock("./useScramble", () => {
  const state = { scramble: "", failed: false };
  const regenerate = jest.fn();
  return { __state: state, __regenerate: regenerate, useScramble: () => ({ ...state, regenerate }) };
});

import * as useScrambleModule from "./useScramble";
const mockHook = useScrambleModule as unknown as {
  __state: { scramble: string; failed: boolean };
  __regenerate: jest.Mock;
};

beforeEach(() => {
  mockHook.__state.scramble = "";
  mockHook.__state.failed = false;
  mockHook.__regenerate.mockClear();
});

describe("ScrambleDisplay", () => {
  it("без скрамбла показывает ожидание и молчит родителю", () => {
    const onChange = jest.fn();
    render(<ScrambleDisplay onChange={onChange} />);
    expect(screen.getByTestId("scramble").textContent).toBe("Генерация...");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("показывает пришедший скрамбл и докладывает его ровно раз", () => {
    const onChange = jest.fn();
    mockHook.__state.scramble = "R U R'";
    render(<ScrambleDisplay onChange={onChange} />);
    expect(screen.getByTestId("scramble").textContent).toBe("R U R'");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("R U R'");
  });

  it("при отказе — текст отказа, а кнопка вызывает regenerate", async () => {
    const user = userEvent.setup();
    mockHook.__state.scramble = "R U R'";
    mockHook.__state.failed = true;
    render(<ScrambleDisplay />);
    expect(screen.getByTestId("scramble").textContent).toBe(
      "Скрамбл не получился — нажмите «Новый скрамбл»"
    );
    await user.click(screen.getByTestId("new-scramble"));
    expect(mockHook.__regenerate).toHaveBeenCalledTimes(1);
  });
});
