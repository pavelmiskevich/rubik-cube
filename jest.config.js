/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  // Unit tests live under src/; Cypress specs are driven by `npm run test:e2e`.
  // scripts/qa carries the CommonJS regression for the measurement browser binding.
  roots: ["<rootDir>/src", "<rootDir>/scripts/qa"],
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
};
