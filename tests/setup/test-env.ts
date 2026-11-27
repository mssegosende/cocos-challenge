// Runs before every test file, before envs.ts reads the environment, and always overwrites:
// a DATABASE_URL from the shell or .env never reaches the tests. Same local-only credentials as the compose.
process.env.PORT = '3001';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5433/cocos_test';
