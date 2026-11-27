import { DataSource, MigrationExecutor } from 'typeorm';
import { getErrorCode } from '../shared/get-error-code';
import { logger } from '../shared/logger';
import { AddOrdersUserIdStatusIndex1795737600000 } from './migrations/1795737600000-AddOrdersUserIdStatusIndex';
import {
  AddMarketDataInstrumentDateUnique1795737660000,
  DuplicateMarketDataError,
} from './migrations/1795737660000-AddMarketDataInstrumentDateUnique';
import { CreateIdempotencyKeys1795737720000 } from './migrations/1795737720000-CreateIdempotencyKeys';

export type MigrationDirection = 'run' | 'revert';

export const ALLOW_REMOTE_FLAG = '--allow-remote';

export interface MigrationOptions {
  // Skips the local-only check, on purpose: only for a database that is yours.
  allowRemote?: boolean;
  createDataSource?: (databaseUrl: string) => DataSource;
}

// URL.hostname keeps the brackets of an IPv6 address. `db` is the compose service: a single-label name that only
// Docker's network resolves, so it can't be the provided database's fully qualified host.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'db']);
// pg-connection-string lets ?host= win over the URL's host; libpq does the same with ?hostaddr=.
const HOST_OVERRIDE_PARAMS = ['host', 'hostaddr'];

export class NonLocalDatabaseError extends Error {
  constructor() {
    // The host stays out of the message: it identifies the database provided by Cocos.
    super(
      `Refusing to run migrations: DATABASE_URL must point to localhost, 127.0.0.1 or db (the compose service), ` +
        `with no host or hostaddr parameter. ` +
        `Add ${ALLOW_REMOTE_FLAG} only if that database is yours.`,
    );
    this.name = 'NonLocalDatabaseError';
  }
}

// The database provided by Cocos may be shared: migrations only ever run against a local one.
export function assertLocalDatabase(databaseUrl: string): void {
  const url = new URL(databaseUrl);
  const overridesHost = HOST_OVERRIDE_PARAMS.some((param) => url.searchParams.has(param));
  if (overridesHost || !LOCAL_HOSTS.has(url.hostname)) {
    throw new NonLocalDatabaseError();
  }
}

// The API's data source doesn't run migrations: without idempotency_keys it answers 501 to new orders.
export function createMigrationDataSource(databaseUrl: string): DataSource {
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    migrations: [
      AddOrdersUserIdStatusIndex1795737600000,
      AddMarketDataInstrumentDateUnique1795737660000,
      CreateIdempotencyKeys1795737720000,
    ],
    connectTimeoutMS: 5000,
  });
}

export async function runMigrations(
  direction: MigrationDirection,
  databaseUrl: string,
  { allowRemote = false, createDataSource = createMigrationDataSource }: MigrationOptions = {},
): Promise<string[]> {
  // Before creating anything, so a non-local database is never even contacted.
  if (!allowRemote) {
    assertLocalDatabase(databaseUrl);
  }

  const dataSource = createDataSource(databaseUrl);
  await dataSource.initialize();
  try {
    if (direction === 'run') {
      const applied = await dataSource.runMigrations({ transaction: 'each' });
      return applied.map((migration) => migration.name);
    }
    // undoLastMigration doesn't say which one it reverted: the newest executed one goes first.
    const [lastExecuted] = await new MigrationExecutor(dataSource).getExecutedMigrations();
    await dataSource.undoLastMigration({ transaction: 'each' });
    return lastExecuted === undefined ? [] : [lastExecuted.name];
  } finally {
    await dataSource.destroy();
  }
}

function isMigrationDirection(value: string | undefined): value is MigrationDirection {
  return value === 'run' || value === 'revert';
}

if (require.main === module) {
  const [direction, ...flags] = process.argv.slice(2);
  if (!isMigrationDirection(direction) || flags.some((flag) => flag !== ALLOW_REMOTE_FLAG)) {
    logger.error(`usage: run-migrations <run|revert> [${ALLOW_REMOTE_FLAG}]`);
    process.exit(1);
  }
  const allowRemote = flags.includes(ALLOW_REMOTE_FLAG);
  if (allowRemote) {
    logger.warn('local-only check off', { flag: ALLOW_REMOTE_FLAG });
  }

  // Imported here so that importing this module (in tests) doesn't read .env.
  import('../config/envs')
    .then(({ envs }) => runMigrations(direction, envs.DATABASE_URL, { allowRemote }))
    .then((names) => {
      if (names.length === 0) {
        logger.info(direction === 'run' ? 'nothing to apply: every migration is already applied' : 'nothing to revert');
      } else {
        logger.info(direction === 'run' ? 'migrations applied' : 'migration reverted', {
          migrations: names.join(', '),
        });
      }
    })
    .catch((error: unknown) => {
      // Only our own messages are logged whole; any other error can include the host.
      const ownError = error instanceof NonLocalDatabaseError || error instanceof DuplicateMarketDataError;
      if (ownError) {
        logger.error(error.message);
      } else {
        logger.error('migrations failed', { code: getErrorCode(error) });
      }
      process.exitCode = 1;
    });
}
