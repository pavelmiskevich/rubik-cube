/*
  Фоновый поток короткого решения: единственное место, где он заводится.

  Вынесено из хука ради тестов: URL потока собирается через `import.meta.url`,
  а это под jest не исполняется. Тесты подменяют этот модуль через `jest.mock`
  и подставляют фейковый воркер, проверяя поведение хука — в том числе
  восстановление после смерти потока (#138).
*/
export function createShortSolverWorker(): Worker {
  return new Worker(new URL("./shortSolver.worker.ts", import.meta.url));
}
