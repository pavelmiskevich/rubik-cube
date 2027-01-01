/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  // Unit tests live under src/; Cypress specs are driven by `npm run test:e2e`.
  // scripts/qa carries the CommonJS regression for the measurement browser binding.
  roots: ["<rootDir>/src", "<rootDir>/scripts/qa"],
  setupFiles: ["<rootDir>/jest.setup.js"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  /*
    Покрытие считается по всем файлам кода, а не только по тем, которые тесты
    почему-то импортируют (#133): без этого отчёт показывал 98 % строк и молчал
    о двадцати восьми файлах — всех страницах `src/app`, RubiksCube,
    CameraCapture, useCameraStream, StatisticsDashboard. Файл без тестов теперь
    виден как 0 %, и это честная отправная точка, а не скрытое «всё хорошо».

    Строки самих тестов в отчёт не входят, иначе они завышали бы покрытие.
  */
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.test.{ts,tsx}",
    "!src/**/*.d.ts",
    // Клиент Prisma (`prisma generate`, в git его нет): чужой код, его строки
    // в отчёте о проекте только двигали бы цифру.
    "!src/generated/**",
    // Модуль короткого решателя: его тест вне замера покрытия (#133, шаг
    // Coverage в ci.yml) — в знаменателе осталось бы то, что шаг сознательно
    // не измеряет, и цифра порогов зависела бы от чужих импортов этого модуля.
    "!src/lib/cube/shortSolver.ts",
    // Генератор скрамблов случайного положения: его тест вызывает shortSolver
    // более 170 раз и также вынесен из шага Coverage в ci.yml.
    "!src/lib/cube/randomStateScrambler.ts",
  ],
  coverageReporters: ["text", "text-summary", "json-summary", "lcov"],
  /*
    Пороги — фактическое покрытие на момент пересчёта (#133), округлённое вниз,
    с запасом примерно в два процентных пункта по каждой метрике: замер
    `npm run test:coverage -- --testPathIgnorePatterns=shortSolver\.test\.ts`
    на этой ветке дал statements 84,88 %, branches 82,21 %, functions 87,28 %,
    lines 84,79 % — пороги 82 / 80 / 85 / 82. Замер без shortSolver.test.ts
    (решение владельца: шаг Coverage в ci.yml) и без его модуля в знаменателе:
    иначе цифра зависела бы от теста с пределом времени. Прежние пороги
    (81 / 77 / 84 / 81) были сняты с другого состава замера и по functions
    оставляли лишь 1,01 п.п. — соседний PR с парой непокрытых функций в UI
    ронял бы обязательный build. Порог не запрещает покрытию расти, но не даёт
    ему незаметно упасть; поднимать порог — отдельная задача со своими тестами.
    Файлы без юнит-тестов (страницы `src/app`, 3D, воркер — их проверяют
    сквозные сценарии) остаются в отчёте как 0 %: исключения для них —
    отдельное решение владельца.
  */
  coverageThreshold: {
    global: {
      statements: 82,
      branches: 80,
      functions: 85,
      lines: 82,
    },
  },
};
