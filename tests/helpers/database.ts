import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DataSource } from 'typeorm';
import { CreateIdempotencyKeys1795737720000 } from '../../src/data/migrations/1795737720000-CreateIdempotencyKeys';
import { CreateBalanceSnapshots1795737780000 } from '../../src/data/migrations/1795737780000-CreateBalanceSnapshots';
import { balanceSnapshotsInTests } from './server';

const TEST_DATABASE_NAME = 'cocos_test';
const LOCAL_TEST_HOSTS = new Set(['localhost', '127.0.0.1']);
const seedSql = readFileSync(path.join(__dirname, '..', '..', 'db', 'database.sql'), 'utf8');

// DROP, not TRUNCATE: the seed recreates the tables and the ids restart, so tests can expect id 12.
// idempotency_keys is recreated too: placing orders needs it. TypeORM's migrations table goes as well: the runner
// tests create it, and what it records would change what the next run applies. The snapshot tables are dropped and
// not recreated: CASCADE would only drop their foreign keys, leaving rows of the previous test.
export async function resetDatabase(dataSource: DataSource): Promise<void> {
  // The database name alone isn't enough: a remote database could also be called cocos_test.
  const url = new URL(String((dataSource.options as { url?: string }).url));
  const hostOverridden = url.searchParams.has('host') || url.searchParams.has('hostaddr');
  if (!LOCAL_TEST_HOSTS.has(url.hostname) || hostOverridden) {
    throw new Error('Refusing to reset a database that is not on localhost: tests only run against the local one');
  }
  const [{ name }] = await dataSource.query('SELECT current_database() AS name');
  if (name !== TEST_DATABASE_NAME) {
    throw new Error(`Refusing to reset "${name}": tests only run against ${TEST_DATABASE_NAME}`);
  }
  await dataSource.query(
    'DROP TABLE IF EXISTS migrations, position_snapshots, balance_snapshots, idempotency_keys, orders, marketdata, ' +
      'instruments, users CASCADE',
  );
  await dataSource.query(seedSql);

  const queryRunner = dataSource.createQueryRunner();
  try {
    await new CreateIdempotencyKeys1795737720000().up(queryRunner);
    if (balanceSnapshotsInTests) {
      await new CreateBalanceSnapshots1795737780000().up(queryRunner);
    }
  } finally {
    await queryRunner.release();
  }
}

export async function countOrders(dataSource: DataSource): Promise<number> {
  const [{ total }] = await dataSource.query('SELECT count(*)::int AS total FROM orders');
  return total;
}

export async function countIdempotencyKeys(dataSource: DataSource): Promise<number> {
  const [{ total }] = await dataSource.query('SELECT count(*)::int AS total FROM idempotency_keys');
  return total;
}
