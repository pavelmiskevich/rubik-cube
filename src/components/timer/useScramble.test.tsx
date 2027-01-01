/**
 * @jest-environment jsdom
 */

import { act, renderHook } from "@testing-library/react";
import type { ScrambleResponse } from "./scramble";
import { createScrambleWorker } from "./scrambleWorker";
import { useScramble } from "./useScramble";

class FakeWorker {
  onmessage: ((event: MessageEvent<ScrambleResponse>) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  readonly posted: unknown[] = [];
  killed = false;

  postMessage(request: unknown): void {
    this.posted.push(request);
  }

  terminate(): void {
    this.killed = true;
  }
}

const workers: FakeWorker[] = [];

jest.mock("./scrambleWorker", () => ({
  createScrambleWorker: jest.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  }),
}));

function doneResponse(id: number, notation: string): ScrambleResponse {
  return { id, kind: "done", notation, ms: 5, builtTables: false };
}

beforeEach(() => {
  workers.length = 0;
  jest.mocked(createScrambleWorker).mockClear();
});

test("штатный поток: запрашивает скрамбл, отбрасывает устаревший ответ и сохраняет прежний при отказе", () => {
  const { result, unmount } = renderHook(({ token }) => useScramble(token), {
    initialProps: { token: 0 },
  });

  expect(workers).toHaveLength(1);
  expect(workers[0].posted).toEqual([{ id: 1 }]);
  expect(result.current.scramble).toBe("");
  expect(result.current.failed).toBe(false);

  act(() => {
    workers[0].onmessage?.({ data: doneResponse(1, "R U") } as MessageEvent<ScrambleResponse>);
  });
  expect(result.current.scramble).toBe("R U");
  expect(result.current.failed).toBe(false);

  // Устаревший ответ с чужим id игнорируется.
  act(() => {
    workers[0].onmessage?.({ data: doneResponse(99, "F2") } as MessageEvent<ScrambleResponse>);
  });
  expect(result.current.scramble).toBe("R U");

  // Новый запрос и ответ failed: прежний скрамбл сохраняется.
  act(() => {
    result.current.regenerate();
  });
  expect(workers[0].posted).toEqual([{ id: 1 }, { id: 2 }]);

  act(() => {
    workers[0].onmessage?.({ data: { id: 2, kind: "failed" } } as MessageEvent<ScrambleResponse>);
  });
  expect(result.current.scramble).toBe("R U");
  expect(result.current.failed).toBe(true);

  unmount();
  expect(workers[0].killed).toBe(true);
});

test("смена refreshToken и ручной regenerate() отправляют монотонные id", () => {
  const { result, rerender, unmount } = renderHook(({ token }) => useScramble(token), {
    initialProps: { token: 0 },
  });

  rerender({ token: 1 });
  act(() => {
    result.current.regenerate();
  });

  expect(workers).toHaveLength(1);
  expect(workers[0].posted).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);

  unmount();
});

test("отказ при создании потока ставит failed, повторная попытка поднимает новый поток", () => {
  jest.mocked(createScrambleWorker).mockImplementationOnce(() => {
    throw new DOMException("Создание потока запрещено", "SecurityError");
  });

  const { result, unmount } = renderHook(() => useScramble(0));

  expect(workers).toHaveLength(0);
  expect(result.current.scramble).toBe("");
  expect(result.current.failed).toBe(true);

  act(() => {
    result.current.regenerate();
  });
  expect(workers).toHaveLength(1);
  expect(workers[0].posted).toEqual([{ id: 1 }]);

  act(() => {
    workers[0].onmessage?.({ data: doneResponse(1, "D L'") } as MessageEvent<ScrambleResponse>);
  });
  expect(result.current.scramble).toBe("D L'");
  expect(result.current.failed).toBe(false);

  unmount();
  expect(workers[0].killed).toBe(true);
});

test.each(["onerror", "onmessageerror"] as const)(
  "после %s поток завершается, старый скрамбл сохраняется, повтор поднимает новый поток",
  (event) => {
    const { result, unmount } = renderHook(() => useScramble(0));

    act(() => {
      workers[0].onmessage?.({ data: doneResponse(1, "U2 R'") } as MessageEvent<ScrambleResponse>);
    });
    expect(result.current.scramble).toBe("U2 R'");

    act(() => {
      workers[0][event]?.({});
    });
    expect(workers[0].killed).toBe(true);
    expect(result.current.scramble).toBe("U2 R'");
    expect(result.current.failed).toBe(true);

    act(() => {
      result.current.regenerate();
    });
    expect(workers).toHaveLength(2);
    expect(workers[1].posted).toEqual([{ id: 2 }]);

    // Запоздавший ответ с номером предыдущего запроса отбрасывается.
    act(() => {
      workers[1].onmessage?.({ data: doneResponse(1, "OLD") } as MessageEvent<ScrambleResponse>);
      workers[1].onmessage?.({ data: doneResponse(2, "B D2") } as MessageEvent<ScrambleResponse>);
    });
    expect(result.current.scramble).toBe("B D2");
    expect(result.current.failed).toBe(false);

    unmount();
    expect(workers[1].killed).toBe(true);
  }
);
