/**
 * @jest-environment jsdom
 */

/*
  Экран «коротко» против мёртвого потока (#138): если воркер упал, текущий
  запрос должен получить отказ, а следующий — поднятый заново воркер, а не
  вечное «ищем». Воркер заводится через shortSolverWorker, чтобы здесь его
  можно было подменить: import.meta.url в jest не работает.
*/

import { act, renderHook, waitFor } from "@testing-library/react";
import { CubeState, SOLVED_CUBE } from "@/lib/cube/state";
import { applyNotation } from "@/lib/cube/moves";
import { ShortSolveResponse } from "./shortSolution";
import { createShortSolverWorker } from "./shortSolverWorker";
import { useShortSolution } from "./useShortSolution";

class FakeWorker {
  onmessage: ((event: MessageEvent<ShortSolveResponse>) => void) | null = null;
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

jest.mock("./shortSolverWorker", () => ({
  createShortSolverWorker: jest.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  }),
}));

const state1: CubeState = SOLVED_CUBE;
const state2: CubeState = applyNotation("R");

beforeEach(() => {
  workers.length = 0;
});

function movesResponse(id: number, moves: string): ShortSolveResponse {
  return { id, kind: "moves", moves, count: moves.split(" ").length, ms: 5, builtTables: false };
}

test("штатный поток: запрос уходит в воркер, ответ возвращается экрану", () => {
  const { result, unmount } = renderHook(({ state }) => useShortSolution(state, true), {
    initialProps: { state: state1 as CubeState | null },
  });

  expect(workers).toHaveLength(1);
  expect(workers[0].posted).toEqual([{ id: 1, state: state1 }]);
  expect(result.current).toEqual({ kind: "working" });

  act(() => workers[0].onmessage?.({ data: movesResponse(1, "R U") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "R U", count: 2 });

  act(() => workers[0].onmessage?.({ data: movesResponse(2, "F") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "R U", count: 2 });

  unmount();
  expect(workers[0].killed).toBe(true);
});

test("поток умер: ждущий запрос получает отказ, воркер убит и сброшен", () => {
  const { result, unmount } = renderHook(() => useShortSolution(state1, true));

  expect(workers).toHaveLength(1);

  act(() => workers[0].onerror?.({}));

  expect(result.current).toEqual({ kind: "failed" });
  expect(workers[0].killed).toBe(true);

  unmount();
});

test("после отказа при создании потока следующая позиция решается (#138)", async () => {
  jest.mocked(createShortSolverWorker).mockImplementationOnce(() => {
    throw new DOMException("Создание потока запрещено", "SecurityError");
  });
  const { result, rerender, unmount } = renderHook(
    (state: CubeState) => useShortSolution(state, true),
    { initialProps: state1 }
  );

  await waitFor(() => expect(result.current).toEqual({ kind: "failed" }));
  expect(workers).toHaveLength(0);

  rerender(state2);
  expect(workers[0].posted).toEqual([{ id: 1, state: state2 }]);
  act(() => workers[0].onmessage?.({ data: movesResponse(1, "U R") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "U R", count: 2 });
  unmount();
  expect(workers[0].killed).toBe(true);
});

test.each(["onerror", "onmessageerror"] as const)("после %s новую позицию решает свежий поток (#138)", (event) => {
  const { result, rerender, unmount } = renderHook(
    ({ state }) => useShortSolution(state, true),
    { initialProps: { state: state1 as CubeState | null } }
  );

  expect(workers).toHaveLength(1);

  act(() => workers[0][event]?.({}));
  expect(result.current).toEqual({ kind: "failed" });
  expect(workers[0].killed).toBe(true);

  rerender({ state: state2 });

  // Мёртвому воркеру не веришь: поднят новый, и именно ему ушёл запрос.
  expect(workers).toHaveLength(2);
  expect(workers[1].posted).toEqual([{ id: 1, state: state2 }]);

  act(() => workers[1].onmessage?.({ data: movesResponse(1, "U R") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "U R", count: 2 });

  unmount();
});

test("смерть потока между запросами: следующий поднимает воркер заново", () => {
  const { result, rerender, unmount } = renderHook(
    ({ state }) => useShortSolution(state, true),
    { initialProps: { state: state1 as CubeState | null } }
  );

  act(() => workers[0].onmessage?.({ data: movesResponse(1, "R U") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "R U", count: 2 });

  act(() => workers[0].onerror?.({}));

  rerender({ state: state2 });

  expect(workers).toHaveLength(2);
  expect(workers[1].posted).toEqual([{ id: 1, state: state2 }]);

  act(() => workers[1].onmessage?.({ data: movesResponse(1, "U R") } as MessageEvent<ShortSolveResponse>));
  expect(result.current).toEqual({ kind: "moves", moves: "U R", count: 2 });

  unmount();
});
