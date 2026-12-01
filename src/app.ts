import { envs } from './config/envs';
import { dataSource } from './data/data-source';
import { balanceSnapshotTablesExist } from './infrastructure/balance-snapshot-table';
import { idempotencyTableExists } from './infrastructure/idempotency-table';
import { createServer } from './presentation/server';
import { getErrorCode } from './shared/get-error-code';
import { logger } from './shared/logger';
import { closeGracefully } from './shutdown';

const SHUTDOWN_TIMEOUT_MS = 8000;

async function main(): Promise<void> {
  try {
    await dataSource.initialize();
  } catch (error) {
    logger.error('database connection failed', { code: getErrorCode(error) });
    process.exit(1);
  }

  const hasIdempotencyTable = await idempotencyTableExists(dataSource);
  if (!hasIdempotencyTable) {
    logger.warn('idempotency_keys table missing: POST /api/v1/orders answers 501', {
      fix: 'npm run migration:run',
    });
  }

  const snapshotsRequested = envs.BALANCE_SNAPSHOT === 'enabled';
  const balanceSnapshots = snapshotsRequested && (await balanceSnapshotTablesExist(dataSource));
  if (snapshotsRequested && !balanceSnapshots) {
    logger.warn('balance snapshot tables missing: balances come from the full order history', {
      fix: 'npm run migration:run',
    });
  }

  const server = createServer(dataSource, { idempotencyTableExists: hasIdempotencyTable, balanceSnapshots });
  const httpServer = server.listen(envs.PORT, () => {
    logger.info('API listening', { port: envs.PORT });
  });

  const shutDown = async (signal: NodeJS.Signals) => {
    logger.info('shutting down', { signal });
    const outcome = await closeGracefully(httpServer, () => dataSource.destroy(), SHUTDOWN_TIMEOUT_MS);
    if (outcome === 'clean') {
      logger.info('closed cleanly');
    } else {
      logger.warn('closed after the timeout, cutting open requests', { timeoutMs: SHUTDOWN_TIMEOUT_MS });
    }
    process.exit(outcome === 'clean' ? 0 : 1);
  };
  // docker compose stop sends SIGTERM; Ctrl+C sends SIGINT.
  process.once('SIGTERM', (signal) => void shutDown(signal));
  process.once('SIGINT', (signal) => void shutDown(signal));
}

void main();
