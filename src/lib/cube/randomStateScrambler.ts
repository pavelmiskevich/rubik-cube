import { CORNER_COUNT, CubeState, EDGE_COUNT } from "./state";
import { formatSequence, invertSequence } from "./moves";
import { solveShort } from "./shortSolver";

/*
  Честный скрамбл: случайное ПОЛОЖЕНИЕ куба, а не случайная последовательность
  ходов. Положение выбирается равномерно из всех собираемых — как на официальных
  стартах, где куб в руках судьи — равномерная выборка, а не двадцать случайных
  поворотов. Отданного положения решатель (`shortSolver`) находит короткое
  решение, а скрамблом становится это решение, развёрнутое задом наперёд:
  человек получает ровно столько ходов, сколько нужно на сборку.

  Модуль живёт рядом с решателем, а не в `../scrambler.ts`: экран `/timer`
  читает его через фоновый поток (`components/timer/scramble.worker.ts`), и в
  основной бандл страницы ни поиск, ни таблицы поиска попадать не должны — то
  же правило, что держит решателя вне бандла страницы в
  `components/solve/shortSolution.ts`.
*/

function shuffle(length: number, random: () => number): number[] {
  const values = Array.from({ length }, (_, index) => index);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function parity(values: readonly number[]): number {
  let inversions = 0;
  for (let i = 0; i < values.length; i++) {
    for (let j = i + 1; j < values.length; j++) if (values[j] < values[i]) inversions++;
  }
  return inversions % 2;
}

/** Равномерно случайное собираемое положение: чётности равны, суммы ориентаций сходятся. */
export function randomCubeState(random: () => number): CubeState {
  const cornerPermutation = shuffle(CORNER_COUNT, random);
  const edgePermutation = shuffle(EDGE_COUNT, random);
  if (parity(cornerPermutation) !== parity(edgePermutation)) {
    [edgePermutation[0], edgePermutation[1]] = [edgePermutation[1], edgePermutation[0]];
  }
  const cornerOrientation = Array.from({ length: CORNER_COUNT }, () => Math.floor(random() * 3));
  cornerOrientation[CORNER_COUNT - 1] =
    (3 - (cornerOrientation.slice(0, CORNER_COUNT - 1).reduce((a, b) => a + b, 0) % 3)) % 3;
  const edgeOrientation = Array.from({ length: EDGE_COUNT }, () => Math.floor(random() * 2));
  edgeOrientation[EDGE_COUNT - 1] =
    edgeOrientation.slice(0, EDGE_COUNT - 1).reduce((a, b) => a + b, 0) % 2;
  return { cornerPermutation, cornerOrientation, edgePermutation, edgeOrientation };
}

/*
  Зерно `random` воспроизводит положение, а не нотацию скрамбла: поиск
  `solveShort` ограничен по времени, и на медленной машине то же положение
  может получить другое — но тоже полное — решение. Положение при этом всегда
  одно: любое решение, развёрнутое задом наперёд из собранного куба, приводит
  ровно к тому положению, которое оно решает.
*/
export function generateRandomStateScramble(random: () => number = Math.random): string {
  for (;;) {
    const solution = solveShort(randomCubeState(random));
    // Пустое решение — выпал собранный куб: один шанс на 4,3·10¹⁹, но пустая
    // строка на экране была бы ошибкой, а не скрамблом. Перерисовываем.
    if (solution.length > 0) return formatSequence(invertSequence(solution));
  }
}
