import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type EnvsModule = typeof import('../../src/config/envs');

const originalCwd = process.cwd();
const originalEnv = { ...process.env };

function loadEnvsFromAFolderWithoutDotEnv(): EnvsModule['envs'] {
  // The Docker image has no .env: the config must start from the environment alone.
  process.chdir(mkdtempSync(path.join(tmpdir(), 'no-dotenv-')));
  let loaded: EnvsModule | undefined;
  jest.isolateModules(() => {
    loaded = require('../../src/config/envs') as EnvsModule;
  });
  return (loaded as EnvsModule).envs;
}

afterEach(() => {
  process.chdir(originalCwd);
  process.env = { ...originalEnv };
  jest.restoreAllMocks();
});

describe('config without a .env file', () => {
  it('loads PORT and DATABASE_URL from the environment', () => {
    const envs = loadEnvsFromAFolderWithoutDotEnv();

    expect(envs).toEqual({ PORT: Number(originalEnv.PORT), DATABASE_URL: originalEnv.DATABASE_URL });
  });

  it('exits with 1 and names the missing variable, without printing any value', () => {
    delete process.env.DATABASE_URL;
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => loadEnvsFromAFolderWithoutDotEnv()).toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
    const printed = errorLog.mock.calls.flat().join('\n');
    expect(printed).toContain('DATABASE_URL');
    expect(printed).not.toContain(String(originalEnv.PORT));
  });
});
