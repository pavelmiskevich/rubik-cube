import * as shortSolverModule from "./shortSolver";
import { randomCubeState, generateRandomStateScramble } from "./randomStateScrambler";
import { applyNotation, applySequence, MOVES } from "./moves";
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

describe("generateRandomStateScramble", () => {
  // 12–30 — эмпирический диапазон длин shortSolver на быстрой машине
  // (спека #130); нижняя граница — суперфлип-подобные позиции, верхняя —
  // редкие далёкие положения, найденные в пределах лимита времени поиска.
  const TOKEN = /^[UDLRFB]['2]?$/;

  it("выдаёт корректную нотацию из 12–30 ходов, длина гуляет", () => {
    const lengths = new Set<number>();
    for (let seed = 1; seed <= 100; seed++) {
      const tokens = generateRandomStateScramble(seeded(seed)).split(" ");
      tokens.forEach((t) => expect(t).toMatch(TOKEN));
      expect(tokens.length).toBeGreaterThanOrEqual(12);
      expect(tokens.length).toBeLessThanOrEqual(30);
      lengths.add(tokens.length);
    }
    expect(lengths.size).toBeGreaterThan(1);
  });

  it("скрамбл ведёт в положение, которое решает решатель", () => {
    for (let seed = 1; seed <= 20; seed++) {
      // Положение после скрамбла, применённого к собранному кубу.
      const state = applyNotation(generateRandomStateScramble(seeded(seed)));
      expect(isSolved(applySequence(state, solveShort(state)))).toBe(true);
    }
  });

  it("зерно воспроизводит положение, даже если нотация различилась", () => {
    const a = applyNotation(generateRandomStateScramble(seeded(42)));
    const b = applyNotation(generateRandomStateScramble(seeded(42)));
    expect(a).toEqual(b);
  });

  it("выпавший собранный куб перерисовывается, а не выдаёт пустую строку", () => {
    const spy = jest.spyOn(shortSolverModule, "solveShort");
    let calls = 0;
    spy.mockImplementation(() => (++calls === 1 ? [] : [MOVES[0]]));
    try {
      const scramble = generateRandomStateScramble(seeded(9));
      expect(scramble.split(" ").length).toBeGreaterThanOrEqual(1);
      expect(calls).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });
});
