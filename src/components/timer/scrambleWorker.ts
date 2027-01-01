/*
  Фабрика фонового потока скрамблера вынесена отдельно ради юнит-тестов:
  конструктор использует `import.meta.url`, который не исполняется в Jest.
  Тесты подменяют этот модуль через `jest.mock` и проверяют поведение хука,
  в том числе восстановление после сбоя потока.
*/
export function createScrambleWorker(): Worker {
  return new Worker(new URL("./scramble.worker.ts", import.meta.url));
}
