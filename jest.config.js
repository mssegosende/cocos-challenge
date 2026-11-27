/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  setupFiles: ['<rootDir>/tests/setup/test-env.ts'],
  // All test files reload the same database: run them one at a time.
  maxWorkers: 1,
};
