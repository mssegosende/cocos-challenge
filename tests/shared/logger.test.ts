import { createLogger } from '../../src/shared/logger';

describe('logger', () => {
  it('writes one JSON line with time, level, message and the fields', () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (line) => lines.push(line) });

    logger.warn('closed after the timeout', { timeoutMs: 8000 });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({
      time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as string,
      level: 'warn',
      msg: 'closed after the timeout',
      timeoutMs: 8000,
    });
  });

  it('writes nothing when silent', () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (line) => lines.push(line), silent: true });

    logger.info('API listening', { port: 3000 });
    logger.error('database connection failed', { code: 'ECONNREFUSED' });

    expect(lines).toEqual([]);
  });
});
