// Scalars only: a body, a headers object or an error can't be passed by mistake, the compiler rejects them.
export type LogFields = Record<string, string | number | boolean | null>;

export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

type LogLevel = 'info' | 'warn' | 'error';

export interface LoggerOptions {
  write: (line: string) => void;
  silent?: boolean;
}

export function createLogger({ write, silent = false }: LoggerOptions): Logger {
  const log = (level: LogLevel, message: string, fields: LogFields = {}) => {
    if (!silent) {
      write(JSON.stringify({ time: new Date().toISOString(), level, msg: message, ...fields }));
    }
  };
  return {
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields) => log('warn', message, fields),
    error: (message, fields) => log('error', message, fields),
  };
}

// Read straight from process.env, not through envs.ts: envs.ts logs its own errors with this logger.
// One JSON line per entry on stdout, which is what Docker keeps and Alloy (observability profile) sends to Loki.
export const logger = createLogger({
  write: (line) => process.stdout.write(`${line}\n`),
  silent: process.env.LOG_LEVEL === 'silent',
});
