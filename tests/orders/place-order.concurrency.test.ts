import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import { createServer } from '../../src/presentation/server';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';

const USER_ID = 1;
const GGAL = 34; // latest close 885.80; user 1 holds none

let server: Express;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  server = createServer(dataSource, { idempotencyTableExists: true });
});

describe('POST /api/v1/orders · concurrent orders from one user (O-s5)', () => {
  it('never spend the same cash twice', async () => {
    // $200,000 → 225 GGAL = $199,305 each. $627,500 available covers 3 ($597,915), not 4.
    const order = { userId: USER_ID, instrumentId: GGAL, side: 'BUY', type: 'MARKET', amount: '200000.00' };

    const responses = await Promise.all(
      // A different key each: five distinct orders, not one retried.
      Array.from({ length: 5 }, () => postOrder(server, order)),
    );

    const statuses = responses.map((response) => response.body.status).sort();
    expect(responses.every((response) => response.status === 201)).toBe(true);
    expect(statuses).toEqual(['FILLED', 'FILLED', 'FILLED', 'REJECTED', 'REJECTED']);
    expect(responses.filter((response) => response.body.status === 'REJECTED').map((response) => response.body.reason)).toEqual([
      'INSUFFICIENT_CASH',
      'INSUFFICIENT_CASH',
    ]);

    const [stored] = await dataSource.query(
      `SELECT count(*)::int AS filled, sum(size * price)::text AS spent
         FROM orders WHERE userid = $1 AND instrumentid = $2 AND status = 'FILLED'`,
      [USER_ID, GGAL],
    );
    expect(stored).toEqual({ filled: 3, spent: '597915.00' });
  });
});
