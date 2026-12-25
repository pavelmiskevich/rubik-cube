/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  // Unit tests live under src/; Cypress specs are driven by `npm run test:e2e`.
  roots: ["<rootDir>/src"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  /*
    Покрытие считается по всем файлам кода, а не только по тем, которые тесты
    почему-то импортируют (#133): без этого отчёт показывал 98 % строк и молчал
    о двадцати восьми файлах — всех страницах `src/app`, RubiksCube,
    CameraCapture, useCameraStream, StatisticsDashboard. Файл без тестов теперь
    виден как 0 %, и это честная отправная точка, а не скрытое «всё хорошо».

    Тесты из отчёта исключены: их строки всегда покрыты themselves, и они только
    раздували бы цифру.
  */
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.test.{ts,tsx}",
    "!src/**/*.d.ts",
    // Клиент Prisma (`prisma generate`, в git его нет): чужой код, его строки
    // в отчёте о проекте только двигали бы цифру.
    "!src/generated/**",
  ],
  coverageReporters: ["text", "text-summary", "json-summary", "lcov"],
  /*
    Порог — фактическое покрытие на момент введения отчёта (#133), округлённое
    вниз и уменьшенное ещё на один процентный пункт: измерено statements
    82,53 %, branches 78,8 %, functions 85,01 %, lines 82,24 % (прогон
    npm run test:coverage на этой ветке). Порог не запрещает покрытию расти,
    но не даёт ему незаметно упасть; пункт запаса — на разбег между машинами
    из-за теста короткого решателя с пределом времени (TECHDEBT, п. 12).
    Поднимать порог — отдельная задача со своими тестами; файлы без тестов
    видны в отчёте как 0 %.
  */
  coverageThreshold: {
    global: {
      statements: 81,
      branches: 77,
      functions: 84,
      lines: 81,
    },
  },
};
