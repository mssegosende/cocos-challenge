/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  setupFiles: ['<rootDir>/tests/setup/test-env.ts'],
  // All test files reload the same database: run them one at a time.
  maxWorkers: 1,
  // Every file in src counts, also the ones no test imports (app.ts).
  collectCoverageFrom: ['<rootDir>/src/**/*.ts'],
  // About 5 points under today's numbers (src 95/87/94/95, domain 99/95/100/99): a new untested module fails the run,
  // the startup code that no test runs (app.ts, the runner's CLI) doesn't. The domain holds the rules, so it's stricter.
  coverageThreshold: {
    global: { statements: 90, branches: 80, functions: 90, lines: 90 },
    './src/domain/': { statements: 95, branches: 90, functions: 100, lines: 95 },
  },
};
