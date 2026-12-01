import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type EnvsModule = typeof import('../../src/config/envs');
type LoggerModule = typeof import('../../src/shared/logger');

const originalCwd = process.cwd();
const originalEnv = { ...process.env };

async function loadEnvsFromAFolderWithoutDotEnv(
  beforeLoading: (isolatedLogger: LoggerModule['logger']) => void = () => undefined,
): Promise<EnvsModule['envs']> {
  // The Docker image has no .env: the config must start from the environment alone.
  process.chdir(mkdtempSync(path.join(tmpdir(), 'no-dotenv-')));
  let loaded: EnvsModule | undefined;
  // A fresh module each time: envs.ts reads the environment when it is first imported. It also gets its own logger,
  // so a spy has to be set on that one.
  await jest.isolateModulesAsync(async () => {
    const { logger } = await import('../../src/shared/logger');
    beforeLoading(logger);
    loaded = await import('../../src/config/envs');
  });
  return (loaded as EnvsModule).envs;
}

afterEach(() => {
  process.chdir(originalCwd);
  process.env = { ...originalEnv };
  jest.restoreAllMocks();
});

describe('config without a .env file', () => {
  it('loads PORT and DATABASE_URL from the environment, with the balance snapshot off by default', async () => {
    delete process.env.BALANCE_SNAPSHOT;

    const envs = await loadEnvsFromAFolderWithoutDotEnv();

    expect(envs).toEqual({
      PORT: Number(originalEnv.PORT),
      DATABASE_URL: originalEnv.DATABASE_URL,
      BALANCE_SNAPSHOT: 'disabled',
    });
  });

  it('BALANCE_SNAPSHOT=enabled turns it on', async () => {
    process.env.BALANCE_SNAPSHOT = 'enabled';

    expect((await loadEnvsFromAFolderWithoutDotEnv()).BALANCE_SNAPSHOT).toBe('enabled');
  });

  it('any other BALANCE_SNAPSHOT value stops the start, instead of guessing', async () => {
    process.env.BALANCE_SNAPSHOT = 'true';
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });

    await expect(loadEnvsFromAFolderWithoutDotEnv()).rejects.toThrow('process.exit');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits with 1 and names the missing variable, without logging any value', async () => {
    delete process.env.DATABASE_URL;
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    let errorLog: jest.SpyInstance | undefined;

    await expect(
      loadEnvsFromAFolderWithoutDotEnv((isolatedLogger) => {
        errorLog = jest.spyOn(isolatedLogger, 'error');
      }),
    ).rejects.toThrow('process.exit');

    expect(exit).toHaveBeenCalledWith(1);
    expect(errorLog).toHaveBeenCalledWith('invalid environment variables', {
      fields: expect.stringContaining('DATABASE_URL') as string,
    });
    expect(JSON.stringify(errorLog?.mock.calls)).not.toContain(String(originalEnv.PORT));
  });
});
