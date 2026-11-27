import { envs } from './config/envs';
import { dataSource } from './data/data-source';
import { idempotencyTableExists } from './infrastructure/idempotency-table';
import { createServer } from './presentation/server';
import { getErrorCode } from './shared/get-error-code';
import { closeGracefully } from './shutdown';

const SHUTDOWN_TIMEOUT_MS = 8000;

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
  } catch (error) {
    console.error(`Database connection failed (${getErrorCode(error)})`);
    process.exit(1);
  }

  const hasIdempotencyTable = await idempotencyTableExists(dataSource);
  if (!hasIdempotencyTable) {
    console.warn(
      'The idempotency_keys table is missing: POST /api/v1/orders answers 501 until you run npm run migration:run',
    );
  }

  const server = createServer(dataSource, { idempotencyTableExists: hasIdempotencyTable });
  const httpServer = server.listen(envs.PORT, () => {
    console.log(`API listening on port ${envs.PORT}`);
  });

  const shutDown = async (signal: NodeJS.Signals) => {
    console.log(`${signal} received: closing`);
    const outcome = await closeGracefully(httpServer, () => dataSource.destroy(), SHUTDOWN_TIMEOUT_MS);
    console.log(outcome === 'clean' ? 'Closed cleanly' : 'Closed after the timeout, cutting open requests');
    process.exit(outcome === 'clean' ? 0 : 1);
  };
  // docker compose stop sends SIGTERM; Ctrl+C sends SIGINT.
  process.once('SIGTERM', (signal) => void shutDown(signal));
  process.once('SIGINT', (signal) => void shutDown(signal));
}

void main();
