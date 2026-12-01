import { DataSource, MigrationExecutor, type Logger as TypeOrmLogger, type MixedList } from 'typeorm';
import { getErrorCode } from '../shared/get-error-code';
import { logger } from '../shared/logger';
import { AddOrdersUserIdStatusIndex1795737600000 } from './migrations/1795737600000-AddOrdersUserIdStatusIndex';
import {
  AddMarketDataInstrumentDateUnique1795737660000,
  DUPLICATE_PAIRS_QUERY,
  DuplicateMarketDataError,
} from './migrations/1795737660000-AddMarketDataInstrumentDateUnique';
import { CreateIdempotencyKeys1795737720000 } from './migrations/1795737720000-CreateIdempotencyKeys';
import { CreateBalanceSnapshots1795737780000 } from './migrations/1795737780000-CreateBalanceSnapshots';

export type MigrationDirection = 'run' | 'revert';
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- TypeORM's own type for a migrations list.
type Migrations = MixedList<Function | string>;

export const ALLOW_REMOTE_FLAG = '--allow-remote';

// Placing orders needs the required one; the optional ones only speed up or tighten the data. Required first, so an
// optional one that fails (the UNIQUE over duplicated prices) can never leave the API without idempotency_keys.
const REQUIRED_MIGRATIONS = [CreateIdempotencyKeys1795737720000];
const OPTIONAL_MIGRATIONS = [
  AddOrdersUserIdStatusIndex1795737600000,
  AddMarketDataInstrumentDateUnique1795737660000,
  CreateBalanceSnapshots1795737780000,
];
const ALL_MIGRATIONS = [...REQUIRED_MIGRATIONS, ...OPTIONAL_MIGRATIONS];

export interface MigrationOptions {
  // Skips the local-only check, on purpose: only for a database that is yours.
  allowRemote?: boolean;
  createDataSource?: (databaseUrl: string, migrations: Migrations) => DataSource;
}

export interface OptionalFailure {
  migration: string;
  reason: string;
  fix: string | null;
}

export interface MigrationRun {
  applied: string[];
  // Optional migrations that failed: the required ones are applied, and the API works without these.
  optionalFailures: OptionalFailure[];
}

// TypeORM prints "Migration … failed, error: <message>" on its own, outside the JSON logs and with the raw message.
// The runner already logs the outcome, so TypeORM's migration output is silenced.
const silentTypeOrmLogger: TypeOrmLogger = {
  logQuery: () => undefined,
  logQueryError: () => undefined,
  logQuerySlow: () => undefined,
  logSchemaBuild: () => undefined,
  logMigration: () => undefined,
  log: () => undefined,
};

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
export function createMigrationDataSource(databaseUrl: string, migrations: Migrations = ALL_MIGRATIONS): DataSource {
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    migrations,
    logger: silentTypeOrmLogger,
    connectTimeoutMS: 5000,
  });
}

async function withDataSource<Result>(dataSource: DataSource, work: () => Promise<Result>): Promise<Result> {
  await dataSource.initialize();
  try {
    return await work();
  } finally {
    await dataSource.destroy();
  }
}

// Only our own messages travel whole; any other error can include the host, so it's reduced to its code.
function describeFailure(error: unknown): { reason: string; fix: string | null } {
  if (error instanceof DuplicateMarketDataError) {
    return { reason: error.message, fix: DUPLICATE_PAIRS_QUERY };
  }
  return { reason: `failed (${getErrorCode(error)})`, fix: null };
}

export async function runMigrations(
  direction: MigrationDirection,
  databaseUrl: string,
  { allowRemote = false, createDataSource = createMigrationDataSource }: MigrationOptions = {},
): Promise<MigrationRun> {
  // Before creating anything, so a non-local database is never even contacted.
  if (!allowRemote) {
    assertLocalDatabase(databaseUrl);
  }

  if (direction === 'revert') {
    // TypeORM undoes the one that ran last (by execution order), so it needs every migration to find it.
    const dataSource = createDataSource(databaseUrl, ALL_MIGRATIONS);
    return withDataSource(dataSource, async () => {
      const [lastExecuted] = await new MigrationExecutor(dataSource).getExecutedMigrations();
      await dataSource.undoLastMigration({ transaction: 'each' });
      return { applied: lastExecuted === undefined ? [] : [lastExecuted.name], optionalFailures: [] };
    });
  }

  // A failure here is the caller's: without these, placing orders can't work.
  const required = createDataSource(databaseUrl, REQUIRED_MIGRATIONS);
  const applied = (await withDataSource(required, () => required.runMigrations({ transaction: 'each' }))).map(
    (migration) => migration.name,
  );

  // Each optional migration on its own: when one fails, TypeORM throws without saying which ones already ran,
  // and a failing one shouldn't stop the others.
  const optionalFailures: OptionalFailure[] = [];
  for (const migration of OPTIONAL_MIGRATIONS) {
    const optional = createDataSource(databaseUrl, [migration]);
    try {
      const ran = await withDataSource(optional, () => optional.runMigrations({ transaction: 'each' }));
      applied.push(...ran.map((entry) => entry.name));
    } catch (error) {
      optionalFailures.push({ migration: migration.name, ...describeFailure(error) });
    }
  }

  return { applied, optionalFailures };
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
    .then(({ applied, optionalFailures }) => {
      if (applied.length === 0 && optionalFailures.length === 0) {
        logger.info(direction === 'run' ? 'nothing to apply: every migration is already applied' : 'nothing to revert');
      } else if (applied.length > 0) {
        logger.info(direction === 'run' ? 'migrations applied' : 'migration reverted', {
          migrations: applied.join(', '),
        });
      }
      // Exit 0 anyway: the required migrations are in place, so the API (and Docker's && start) can go on.
      for (const failure of optionalFailures) {
        logger.warn('optional migration failed: the API works without it', { ...failure });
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
