import { existsSync } from 'node:fs';
import { z } from 'zod';
import { logger } from '../shared/logger';

const envFilePath = '.env';

// Values already set in the environment (Docker, CI) win over the file.
if (existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath);
}

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Off unless asked for: the snapshot is only right where the API is the only writer of orders.
  BALANCE_SNAPSHOT: z.enum(['enabled', 'disabled']).default('disabled'),
});

const parsedEnvs = envSchema.safeParse(process.env);

if (!parsedEnvs.success) {
  // Field names and messages only: values may hold credentials.
  const fieldErrors = parsedEnvs.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  logger.error('invalid environment variables', { fields: fieldErrors.join('; ') });
  process.exit(1);
}

export const envs = parsedEnvs.data;
