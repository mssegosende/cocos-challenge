import request from 'supertest';
import type { DataSource as TypeOrmDataSource, QueryRunner } from 'typeorm';
import { dataSource } from '../../src/data/data-source';
import {
  AddMarketDataInstrumentDateUnique1795737660000,
  DuplicateMarketDataError,
  MARKETDATA_INSTRUMENT_DATE_UNIQUE,
} from '../../src/data/migrations/1795737660000-AddMarketDataInstrumentDateUnique';
import {
  AddOrdersUserIdStatusIndex1795737600000,
  ORDERS_USERID_STATUS_INDEX,
} from '../../src/data/migrations/1795737600000-AddOrdersUserIdStatusIndex';
import { NonLocalDatabaseError, assertLocalDatabase, runMigrations } from '../../src/data/run-migrations';
import { createServer } from '../../src/presentation/server';
import { resetDatabase } from '../helpers/database';

const PAMP = 47;

// up/down are called directly, so these tests never depend on TypeORM's migrations table.
const indexMigration = new AddOrdersUserIdStatusIndex1795737600000();
const uniqueMigration = new AddMarketDataInstrumentDateUnique1795737660000();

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
  const rows = await dataSource.query('SELECT 1 FROM pg_constraint WHERE conname = $1', [MARKETDATA_INSTRUMENT_DATE_UNIQUE]);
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

    const response = await request(createServer(dataSource))
      .post('/api/v1/orders')
      .send({ userId: 1, instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'FILLED', size: 10, price: '925.85' });
  });
});

describe('migration runner: local databases only', () => {
  it.each([
    ['a non-local host', 'postgresql://someone:secret@example.com:5432/shared'],
    ['a local host overridden by ?host=', 'postgresql://u:p@localhost/db?host=example.com'],
    ['a local host overridden by ?hostaddr=', 'postgresql://u:p@localhost/db?hostaddr=203.0.113.10'],
  ])('refuses %s before creating any connection, without printing the host', async (_case, databaseUrl) => {
    const createDataSource = jest.fn<TypeOrmDataSource, [string]>();

    const run = runMigrations('run', databaseUrl, createDataSource);

    await expect(run).rejects.toThrow(NonLocalDatabaseError);
    await expect(run).rejects.not.toThrow(/example\.com|203\.0\.113/);
    expect(createDataSource).not.toHaveBeenCalled();
  });

  it('accepts localhost and 127.0.0.1', () => {
    expect(() => assertLocalDatabase('postgresql://cocos:cocos@localhost:5434/cocos')).not.toThrow();
    expect(() => assertLocalDatabase('postgresql://test:test@127.0.0.1:5433/cocos_test')).not.toThrow();
  });
});
