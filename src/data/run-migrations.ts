import { DataSource, MigrationExecutor } from 'typeorm';
import { getErrorCode } from '../shared/get-error-code';
import { AddOrdersUserIdStatusIndex1795737600000 } from './migrations/1795737600000-AddOrdersUserIdStatusIndex';
import {
  AddMarketDataInstrumentDateUnique1795737660000,
  DuplicateMarketDataError,
} from './migrations/1795737660000-AddMarketDataInstrumentDateUnique';

export type MigrationDirection = 'run' | 'revert';

// URL.hostname keeps the brackets of an IPv6 address.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
// pg-connection-string lets ?host= win over the URL's host; libpq does the same with ?hostaddr=.
const HOST_OVERRIDE_PARAMS = ['host', 'hostaddr'];

export class NonLocalDatabaseError extends Error {
  constructor() {
    // The host stays out of the message: it identifies the database provided by Cocos.
    super('Refusing to run migrations: DATABASE_URL must point to localhost or 127.0.0.1, with no host or hostaddr parameter');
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

// The API's data source doesn't know these migrations: it runs the same with or without them.
export function createMigrationDataSource(databaseUrl: string): DataSource {
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    migrations: [AddOrdersUserIdStatusIndex1795737600000, AddMarketDataInstrumentDateUnique1795737660000],
    connectTimeoutMS: 5000,
  });
}

// Returns the names of the migrations applied (run) or reverted (revert).
export async function runMigrations(
  direction: MigrationDirection,
  databaseUrl: string,
  createDataSource: (databaseUrl: string) => DataSource = createMigrationDataSource,
): Promise<string[]> {
  // Before creating anything, so a non-local database is never even contacted.
  assertLocalDatabase(databaseUrl);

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
  const direction = process.argv[2];
  if (!isMigrationDirection(direction)) {
    console.error('Usage: run-migrations <run|revert>');
    process.exit(1);
  }

  // Imported here so that importing this module (in tests) doesn't read .env.
  import('../config/envs')
    .then(({ envs }) => runMigrations(direction, envs.DATABASE_URL))
    .then((names) => {
      if (names.length === 0) {
        console.log(direction === 'run' ? 'Nothing to apply: every migration is already applied.' : 'Nothing to revert.');
      } else {
        console.log(`${direction === 'run' ? 'Applied' : 'Reverted'}: ${names.join(', ')}`);
      }
    })
    .catch((error: unknown) => {
      // Only our own messages are printed whole; any other error can include the host.
      const ownError = error instanceof NonLocalDatabaseError || error instanceof DuplicateMarketDataError;
      console.error(ownError ? error.message : `Migrations failed (${getErrorCode(error)})`);
      process.exitCode = 1;
    });
}
