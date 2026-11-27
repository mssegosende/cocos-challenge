import { envs } from './config/envs';
import { dataSource } from './data/data-source';
import { idempotencyTableExists } from './infrastructure/idempotency-table';
import { createServer } from './presentation/server';
import { getErrorCode } from './shared/get-error-code';

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
  } catch (error) {
    console.error(`Database connection failed (${getErrorCode(error)})`);
    process.exit(1);
  }

  const hasIdempotencyTable = await idempotencyTableExists(dataSource);
  if (!hasIdempotencyTable) {
    console.warn('The idempotency_keys table is missing: POST /api/v1/orders answers 501 until you run npm run migration:run');
  }

  const server = createServer(dataSource, { idempotencyTableExists: hasIdempotencyTable });
  server.listen(envs.PORT, () => {
    console.log(`API listening on port ${envs.PORT}`);
  });
}

void main();
