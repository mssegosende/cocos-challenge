import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DataSource } from 'typeorm';

const TEST_DATABASE_NAME = 'cocos_test';
const seedSql = readFileSync(path.join(__dirname, '..', '..', 'db', 'database.sql'), 'utf8');

// DROP, not TRUNCATE: the seed recreates the tables and the ids restart, so tests can expect id 12.
export async function resetDatabase(dataSource: DataSource): Promise<void> {
  const [{ name }] = await dataSource.query('SELECT current_database() AS name');
  if (name !== TEST_DATABASE_NAME) {
    throw new Error(`Refusing to reset "${name}": tests only run against ${TEST_DATABASE_NAME}`);
  }
  await dataSource.query('DROP TABLE IF EXISTS orders, marketdata, instruments, users CASCADE');
  await dataSource.query(seedSql);
}

export async function countOrders(dataSource: DataSource): Promise<number> {
  const [{ total }] = await dataSource.query('SELECT count(*)::int AS total FROM orders');
  return total;
}
