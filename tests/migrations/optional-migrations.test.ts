import type { DataSource as TypeOrmDataSource, QueryRunner } from 'typeorm';
import { dataSource } from '../../src/data/data-source';
import {
  AddMarketDataInstrumentDateUnique1795737660000,
  DUPLICATE_PAIRS_QUERY,
  DuplicateMarketDataError,
  MARKETDATA_INSTRUMENT_DATE_UNIQUE,
} from '../../src/data/migrations/1795737660000-AddMarketDataInstrumentDateUnique';
import {
  AddOrdersUserIdStatusIndex1795737600000,
  ORDERS_USERID_STATUS_INDEX,
} from '../../src/data/migrations/1795737600000-AddOrdersUserIdStatusIndex';
import { CreateIdempotencyKeys1795737720000 } from '../../src/data/migrations/1795737720000-CreateIdempotencyKeys';
import { CreateBalanceSnapshots1795737780000 } from '../../src/data/migrations/1795737780000-CreateBalanceSnapshots';
import { NonLocalDatabaseError, assertLocalDatabase, runMigrations } from '../../src/data/run-migrations';
import { idempotencyTableExists } from '../../src/infrastructure/idempotency-table';
import { createServer } from '../../src/presentation/server';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';

const PAMP = 47;

// up/down are called directly, so these tests never depend on TypeORM's migrations table.
const indexMigration = new AddOrdersUserIdStatusIndex1795737600000();
const uniqueMigration = new AddMarketDataInstrumentDateUnique1795737660000();
const idempotencyMigration = new CreateIdempotencyKeys1795737720000();

let queryRunner: QueryRunner;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  queryRunner = dataSource.createQueryRunner();
});

afterEach(async () => {
  await queryRunner.release();
});

async function indexExists(): Promise<boolean> {
  const rows = await dataSource.query('SELECT 1 FROM pg_indexes WHERE indexname = $1', [ORDERS_USERID_STATUS_INDEX]);
  return rows.length === 1;
}

async function uniqueExists(): Promise<boolean> {
  const rows = await dataSource.query('SELECT 1 FROM pg_constraint WHERE conname = $1', [
    MARKETDATA_INSTRUMENT_DATE_UNIQUE,
  ]);
  return rows.length === 1;
}

async function applyBoth(): Promise<void> {
  await indexMigration.up(queryRunner);
  await uniqueMigration.up(queryRunner);
}

describe('optional migrations', () => {
  it('up is idempotent: running it twice creates the index and the UNIQUE once', async () => {
    await applyBoth();
    await applyBoth();

    expect(await indexExists()).toBe(true);
    expect(await uniqueExists()).toBe(true);
  });

  it('down is idempotent and leaves the schema as provided', async () => {
    await applyBoth();

    for (let round = 1; round <= 2; round += 1) {
      await uniqueMigration.down(queryRunner);
      await indexMigration.down(queryRunner);
    }

    expect(await indexExists()).toBe(false);
    expect(await uniqueExists()).toBe(false);
  });

  it('the UNIQUE refuses to run while marketdata has duplicates, and changes nothing', async () => {
    await dataSource.query(
      `INSERT INTO marketdata (instrumentid, date, close, previousclose) VALUES ($1, '2023-07-14', 925.85, 921.80)`,
      [PAMP],
    );

    await expect(uniqueMigration.up(queryRunner)).rejects.toThrow(DuplicateMarketDataError);
    expect(await uniqueExists()).toBe(false);
  });

  it('the API keeps placing orders with the migrations applied', async () => {
    await applyBoth();

    const response = await postOrder(createServer(dataSource, { idempotencyTableExists: true }), {
      userId: 1,
      instrumentId: PAMP,
      side: 'BUY',
      type: 'MARKET',
      size: 10,
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'FILLED', size: 10, price: '925.85' });
  });
});

describe('idempotency_keys migration', () => {
  it('up and down are idempotent', async () => {
    await idempotencyMigration.up(queryRunner);
    await idempotencyMigration.up(queryRunner);
    expect(await idempotencyTableExists(dataSource)).toBe(true);

    await idempotencyMigration.down(queryRunner);
    await idempotencyMigration.down(queryRunner);
    expect(await idempotencyTableExists(dataSource)).toBe(false);
  });
});

describe('migration runner: local databases only, unless --allow-remote', () => {
  it.each([
    ['a non-local host', 'postgresql://someone:secret@example.com:5432/shared'],
    ['a local host overridden by ?host=', 'postgresql://u:p@localhost/db?host=example.com'],
    ['a local host overridden by ?hostaddr=', 'postgresql://u:p@localhost/db?hostaddr=203.0.113.10'],
    ['a host that only starts with db', 'postgresql://u:p@db.example.com:5432/cocos'],
    ['the compose host overridden by ?host=', 'postgresql://cocos:cocos@db:5432/cocos?host=example.com'],
  ])('refuses %s before creating any connection, without printing the host', async (_case, databaseUrl) => {
    const createDataSource = jest.fn<TypeOrmDataSource, [string, unknown]>();

    const run = runMigrations('run', databaseUrl, { createDataSource });

    await expect(run).rejects.toThrow(NonLocalDatabaseError);
    await expect(run).rejects.not.toThrow(/example\.com|203\.0\.113/);
    expect(createDataSource).not.toHaveBeenCalled();
  });

  it('refuses a revert against a non-local host too, before creating any connection', async () => {
    const createDataSource = jest.fn<TypeOrmDataSource, [string, unknown]>();

    // .invalid is reserved and never resolves (RFC 6761): even a missing check couldn't reach a real database.
    const revert = runMigrations('revert', 'postgresql://user:pass@db.invalid:5432/cocos', { createDataSource });

    await expect(revert).rejects.toThrow(NonLocalDatabaseError);
    expect(createDataSource).not.toHaveBeenCalled();
  });

  it('accepts localhost, 127.0.0.1 and db (the compose service)', () => {
    expect(() => assertLocalDatabase('postgresql://cocos:cocos@localhost:5434/cocos')).not.toThrow();
    expect(() => assertLocalDatabase('postgresql://test:test@127.0.0.1:5433/cocos_test')).not.toThrow();
    expect(() => assertLocalDatabase('postgresql://cocos:cocos@db:5432/cocos')).not.toThrow();
  });

  it('with allowRemote, a non-local host reaches the data source', async () => {
    const databaseUrl = 'postgresql://someone:secret@example.com:5432/shared';
    const fakeDataSource = {
      initialize: jest.fn(),
      runMigrations: jest.fn(() => Promise.resolve([])),
      destroy: jest.fn(),
    };
    const createDataSource = jest.fn(() => fakeDataSource as unknown as TypeOrmDataSource);

    await expect(runMigrations('run', databaseUrl, { allowRemote: true, createDataSource })).resolves.toEqual({
      applied: [],
      optionalFailures: [],
    });
    expect(createDataSource).toHaveBeenCalledWith(databaseUrl, expect.any(Array));
    expect(fakeDataSource.destroy).toHaveBeenCalled();
  });
});

describe('migration runner: the required migration first, optional ones never block it', () => {
  const testDatabaseUrl = String(process.env.DATABASE_URL);

  async function tableExists(name: string): Promise<boolean> {
    const [{ found }] = await dataSource.query<{ found: boolean }[]>('SELECT to_regclass($1) IS NOT NULL AS found', [
      name,
    ]);
    return found;
  }

  beforeEach(async () => {
    // resetDatabase creates idempotency_keys for the API tests; here the runner has to create it.
    await idempotencyMigration.down(queryRunner);
  });

  it('with a duplicated (instrumentid, date), idempotency_keys is still created and the UNIQUE is reported', async () => {
    await dataSource.query(
      `INSERT INTO marketdata (instrumentid, date, close, previousclose) VALUES ($1, '2023-07-14', 925.85, 921.80)`,
      [PAMP],
    );

    const run = await runMigrations('run', testDatabaseUrl);

    expect(run.applied).toEqual([
      'CreateIdempotencyKeys1795737720000',
      'AddOrdersUserIdStatusIndex1795737600000',
      'CreateBalanceSnapshots1795737780000',
    ]);
    expect(run.optionalFailures).toEqual([
      {
        migration: 'AddMarketDataInstrumentDateUnique1795737660000',
        reason: 'marketdata has 1 duplicated (instrumentid, date) pair(s): remove them before adding the UNIQUE',
        fix: DUPLICATE_PAIRS_QUERY,
      },
    ]);
    expect(await tableExists('idempotency_keys')).toBe(true);
    expect(await uniqueExists()).toBe(false);
  });

  it('without duplicates, all four are applied', async () => {
    const run = await runMigrations('run', testDatabaseUrl);

    expect(run).toEqual({
      applied: [
        'CreateIdempotencyKeys1795737720000',
        'AddOrdersUserIdStatusIndex1795737600000',
        'AddMarketDataInstrumentDateUnique1795737660000',
        'CreateBalanceSnapshots1795737780000',
      ],
      optionalFailures: [],
    });
    expect(await tableExists('idempotency_keys')).toBe(true);
    expect(await indexExists()).toBe(true);
    expect(await uniqueExists()).toBe(true);
    expect(await tableExists('balance_snapshots')).toBe(true);
    expect(await tableExists('position_snapshots')).toBe(true);
  });

  it('a failing required migration still stops the run, before any optional one', async () => {
    // idempotency_keys references orders: without it, the required migration can't be created.
    await dataSource.query('DROP TABLE orders CASCADE');

    await expect(runMigrations('run', testDatabaseUrl)).rejects.toThrow();
    expect(await tableExists('idempotency_keys')).toBe(false);
    expect(await uniqueExists()).toBe(false);
    expect(await tableExists('balance_snapshots')).toBe(false);
  });

  it('a revert undoes the migration that ran last, not the newest by name', async () => {
    await runMigrations('run', testDatabaseUrl);

    const firstRevert = await runMigrations('revert', testDatabaseUrl);
    const secondRevert = await runMigrations('revert', testDatabaseUrl);

    expect(firstRevert.applied).toEqual(['CreateBalanceSnapshots1795737780000']);
    expect(await tableExists('balance_snapshots')).toBe(false);
    expect(await tableExists('position_snapshots')).toBe(false);
    expect(secondRevert.applied).toEqual(['AddMarketDataInstrumentDateUnique1795737660000']);
    expect(await uniqueExists()).toBe(false);
    expect(await tableExists('idempotency_keys')).toBe(true);
  });

  it('the snapshot migration is idempotent and reversible', async () => {
    const snapshotMigration = new CreateBalanceSnapshots1795737780000();

    await snapshotMigration.up(queryRunner);
    await snapshotMigration.up(queryRunner);
    expect(await tableExists('balance_snapshots')).toBe(true);
    expect(await tableExists('position_snapshots')).toBe(true);

    await snapshotMigration.down(queryRunner);
    await snapshotMigration.down(queryRunner);
    expect(await tableExists('balance_snapshots')).toBe(false);
    expect(await tableExists('position_snapshots')).toBe(false);
  });
});
