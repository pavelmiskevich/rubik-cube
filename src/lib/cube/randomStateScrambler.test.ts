import { randomCubeState } from "./randomStateScrambler";
import { isSolved } from "./predicates";
import { solveShort } from "./shortSolver";
import { getTables } from "./shortSolverTables";

/*
  Генератор равномерно случайного положения — тот же приём, что в выборке
  shortSolver.test: зерно задаёт случай воспроизводимым, чтобы тест, зависящий
  от удачи, однажды не упал на чужой ветке. Таблицы решателя строятся один раз
  на файл.
*/

function seeded(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value / 2147483648;
  };
}

beforeAll(() => {
  getTables();
});

describe("randomCubeState", () => {
  it("порождает только собираемые положения", () => {
    for (let seed = 1; seed <= 50; seed++) {
      expect(() => solveShort(randomCubeState(seeded(seed)))).not.toThrow();
    }
  });

  it("зерно задаёт положение однозначно", () => {
    expect(randomCubeState(seeded(7))).toEqual(randomCubeState(seeded(7)));
    expect(randomCubeState(seeded(7))).not.toEqual(randomCubeState(seeded(8)));
  });

  it("разные зерна дают перемешанный куб, а не собранный", () => {
    const states = Array.from({ length: 10 }, (_, i) => randomCubeState(seeded(100 + i)));
    expect(states.some((s) => isSolved(s))).toBe(false);
    const solvedPieces = (s: (typeof states)[number]) =>
      s.cornerPermutation.filter((p, i) => p === i).length +
      s.edgePermutation.filter((p, i) => p === i).length;
    expect(Math.max(...states.map(solvedPieces))).toBeLessThan(6);
  });
});
