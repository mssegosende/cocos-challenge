import Decimal from 'decimal.js';
import type { Express } from 'express';
import request from 'supertest';
import type { QueryRunner } from 'typeorm';
import { dataSource } from '../../src/data/data-source';
import { CreateBalanceSnapshots1795737780000 } from '../../src/data/migrations/1795737780000-CreateBalanceSnapshots';
import { emptyFilledTotals, foldFilled, type LedgerOrder } from '../../src/domain/balance';
import type { OrderSide, OrderStatus } from '../../src/domain/order';
import { balanceSnapshotTablesExist } from '../../src/infrastructure/balance-snapshot-table';
import { createServer } from '../../src/presentation/server';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';
import { ARS, BMA, METR, PAMP } from '../fixtures/seed';

const SEED_USER_IDS = [1, 2, 3, 4];
const USER_ID = 1;
const GGAL = 34; // latest close 885.80; user 1 holds none

const snapshotMigration = new CreateBalanceSnapshots1795737780000();

let queryRunner: QueryRunner;
let withSnapshots: Express;
let fullHistory: Express;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  queryRunner = dataSource.createQueryRunner();
  await snapshotMigration.up(queryRunner);
  withSnapshots = createServer(dataSource, { idempotencyTableExists: true, balanceSnapshots: true });
  fullHistory = createServer(dataSource, { idempotencyTableExists: true, balanceSnapshots: false });
});

afterEach(async () => {
  await queryRunner.release();
});

function placeOrder(server: Express, body: object) {
  return postOrder(server, { userId: USER_ID, ...body });
}

function cancelOrder(server: Express, orderId: number) {
  return request(server).post(`/api/v1/orders/${orderId}/cancel`).send({ userId: USER_ID });
}

// CASH_IN and CASH_OUT don't go through the API yet (O1), so they're inserted here, each committed before the next
// order: the one way another writer can't break the snapshot.
async function insertCashOrder(side: OrderSide, amount: number): Promise<void> {
  await dataSource.query(
    `INSERT INTO orders (instrumentid, userid, size, price, type, side, status, datetime)
     VALUES ($1, $2, $3, 1, 'MARKET', $4, 'FILLED', now())`,
    [ARS, USER_ID, amount, side],
  );
}

interface StoredSnapshot {
  cutoffOrderId: number;
  cash: string;
  positions: { instrumentId: number; quantity: number; boughtShares: number; boughtValue: string }[];
}

async function readSnapshot(userId: number): Promise<StoredSnapshot | null> {
  const [snapshot] = await dataSource.query<{ cutoffOrderId: number; cash: string }[]>(
    'SELECT cutofforderid AS "cutoffOrderId", cash::text AS cash FROM balance_snapshots WHERE userid = $1',
    [userId],
  );
  if (snapshot === undefined) {
    return null;
  }
  const positions = await dataSource.query<StoredSnapshot['positions']>(
    `SELECT instrumentid AS "instrumentId", quantity, boughtshares AS "boughtShares", boughtvalue::text AS "boughtValue"
       FROM position_snapshots WHERE userid = $1 ORDER BY instrumentid`,
    [userId],
  );
  return { ...snapshot, positions };
}

// The stored snapshot must be exactly the FILLED orders up to its cutoff, added up from scratch.
async function expectSnapshotMatchesOrders(userId: number): Promise<void> {
  const snapshot = await readSnapshot(userId);
  if (snapshot === null) {
    return;
  }
  const rows = await dataSource.query<
    { instrumentId: number; side: OrderSide; size: number; price: string; status: OrderStatus }[]
  >(
    `SELECT instrumentid AS "instrumentId", side, size, price::text AS price, status FROM orders
      WHERE userid = $1 AND id <= $2 AND status = 'FILLED' AND instrumentid IS NOT NULL AND size IS NOT NULL
        AND price IS NOT NULL AND side IN ('BUY', 'SELL', 'CASH_IN', 'CASH_OUT')`,
    [userId, snapshot.cutoffOrderId],
  );
  const orders: LedgerOrder[] = rows.map((row) => ({ ...row, price: new Decimal(row.price) }));
  const expected = foldFilled(emptyFilledTotals(), orders);

  // Compared as Decimals: Postgres may write 100 as "100.00", which is the same amount.
  expect({ userId, cash: new Decimal(snapshot.cash).toFixed() }).toEqual({ userId, cash: expected.cash.toFixed() });
  expect(
    snapshot.positions.map((position) => ({ ...position, boughtValue: new Decimal(position.boughtValue).toFixed() })),
  ).toEqual(
    [...expected.positions.entries()]
      .sort(([first], [second]) => first - second)
      .map(([instrumentId, position]) => ({
        instrumentId,
        quantity: position.quantity,
        boughtShares: position.boughtShares,
        boughtValue: position.boughtValue.toFixed(),
      })),
  );
}

// Same database, two servers: one reads the snapshot, the other the full history. Every user's portfolio must be
// identical, and each stored snapshot must equal its orders added up from scratch.
async function expectSameBalances(): Promise<void> {
  for (const userId of SEED_USER_IDS) {
    const [fromSnapshot, fromHistory] = await Promise.all([
      request(withSnapshots).get(`/api/v1/portfolio/${userId}`),
      request(fullHistory).get(`/api/v1/portfolio/${userId}`),
    ]);
    expect(fromSnapshot.status).toBe(200);
    expect({ userId, ...fromSnapshot.body }).toEqual({ userId, ...fromHistory.body });
    await expectSnapshotMatchesOrders(userId);
  }
}

async function snapshotCount(): Promise<number> {
  const [{ total }] = await dataSource.query<{ total: number }[]>(
    'SELECT count(*)::int AS total FROM balance_snapshots',
  );
  return total;
}

describe('balance snapshot · same balances as the full history', () => {
  it('every seed user, before and after their first order', async () => {
    await expectSameBalances();

    for (const userId of SEED_USER_IDS) {
      const response = await postOrder(withSnapshots, {
        userId,
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        size: 1,
      });
      expect(response.status).toBe(201);
    }

    expect(await snapshotCount()).toBe(SEED_USER_IDS.length);
    await expectSameBalances();
  });

  it('a sequence of buys, sells, cash in and out, NEW orders, cancels and rejections', async () => {
    let limitSellId = 0;
    // Each API step names the status it must get, so the sequence really goes through every case.
    const steps: {
      description: string;
      run: () => Promise<{ body: { status?: string; id?: number } } | void>;
      expectedStatus?: string;
    }[] = [
      {
        description: 'MARKET BUY',
        expectedStatus: 'FILLED',
        run: () => placeOrder(withSnapshots, { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 }),
      },
      {
        description: 'MARKET SELL',
        expectedStatus: 'FILLED',
        run: () => placeOrder(withSnapshots, { instrumentId: METR, side: 'SELL', type: 'MARKET', size: 100 }),
      },
      { description: 'CASH_IN', run: () => insertCashOrder('CASH_IN', 50_000) },
      {
        description: 'LIMIT BUY',
        expectedStatus: 'NEW',
        run: () =>
          placeOrder(withSnapshots, { instrumentId: GGAL, side: 'BUY', type: 'LIMIT', size: 20, price: '880.00' }),
      },
      {
        description: 'LIMIT SELL',
        expectedStatus: 'NEW',
        run: async () => {
          const response = await placeOrder(withSnapshots, {
            instrumentId: PAMP,
            side: 'SELL',
            type: 'LIMIT',
            size: 5,
            price: '990.00',
          });
          limitSellId = response.body.id as number;
          return response;
        },
      },
      {
        description: 'SELL of 50 with 5 reserved',
        expectedStatus: 'REJECTED',
        run: () => placeOrder(withSnapshots, { instrumentId: PAMP, side: 'SELL', type: 'MARKET', size: 50 }),
      },
      {
        description: 'cancel the LIMIT SELL',
        expectedStatus: 'CANCELLED',
        run: () => cancelOrder(withSnapshots, limitSellId),
      },
      {
        description: 'the whole PAMP position out',
        expectedStatus: 'FILLED',
        run: () => placeOrder(withSnapshots, { instrumentId: PAMP, side: 'SELL', type: 'MARKET', size: 50 }),
      },
      { description: 'CASH_OUT', run: () => insertCashOrder('CASH_OUT', 20_000) },
      {
        description: 'SELL below a negative position',
        expectedStatus: 'REJECTED',
        run: () => placeOrder(withSnapshots, { instrumentId: BMA, side: 'SELL', type: 'MARKET', size: 1 }),
      },
      {
        description: 'zero shares',
        expectedStatus: 'REJECTED',
        run: () => placeOrder(withSnapshots, { instrumentId: GGAL, side: 'BUY', type: 'MARKET', amount: '10.00' }),
      },
      {
        description: 'not enough cash',
        expectedStatus: 'REJECTED',
        run: () =>
          placeOrder(withSnapshots, { instrumentId: GGAL, side: 'BUY', type: 'MARKET', amount: '99999999.99' }),
      },
      {
        description: 'PAMP bought again',
        expectedStatus: 'FILLED',
        run: () => placeOrder(withSnapshots, { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 7 }),
      },
      {
        description: 'MARKET BUY by amount',
        expectedStatus: 'FILLED',
        run: () => placeOrder(withSnapshots, { instrumentId: METR, side: 'BUY', type: 'MARKET', amount: '5000.00' }),
      },
    ];

    for (const step of steps) {
      const response = await step.run();
      if (step.expectedStatus !== undefined) {
        expect({ step: step.description, status: response?.body.status }).toEqual({
          step: step.description,
          status: step.expectedStatus,
        });
      }
      await expectSameBalances();
      if (step.description === 'the whole PAMP position out') {
        const portfolio = await request(withSnapshots).get(`/api/v1/portfolio/${USER_ID}`);
        expect(
          portfolio.body.positions.map((position: { instrumentId: number }) => position.instrumentId),
        ).not.toContain(PAMP);
      }
    }

    // Today's rule (S-s4): every FILLED buy, the ones before selling out included: (50 × 930 + 17 × 925.85) / 67.
    const portfolio = await request(withSnapshots).get(`/api/v1/portfolio/${USER_ID}`);
    const pamp = portfolio.body.positions.find((position: { instrumentId: number }) => position.instrumentId === PAMP);
    expect(pamp).toMatchObject({ quantity: 7, avgPrice: '928.95' });
  });

  it('on, off and on again: orders placed while off are still counted', async () => {
    const buy = { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 2 };

    for (let round = 0; round < 3; round += 1) {
      await placeOrder(withSnapshots, buy);
    }
    const cutoffBefore = (await readSnapshot(USER_ID))?.cutoffOrderId;

    for (let round = 0; round < 3; round += 1) {
      await placeOrder(fullHistory, buy);
      await placeOrder(fullHistory, { instrumentId: GGAL, side: 'BUY', type: 'LIMIT', size: 1, price: '800.00' });
    }
    // Off: the cutoff doesn't move, and every order placed meanwhile has a higher id.
    expect((await readSnapshot(USER_ID))?.cutoffOrderId).toBe(cutoffBefore);
    await expectSameBalances();

    for (let round = 0; round < 3; round += 1) {
      await placeOrder(withSnapshots, buy);
    }
    expect((await readSnapshot(USER_ID))?.cutoffOrderId).toBeGreaterThan(Number(cutoffBefore));
    await expectSameBalances();
  });

  it('cancelling a NEW order never touches the snapshot', async () => {
    const limit = await placeOrder(withSnapshots, {
      instrumentId: GGAL,
      side: 'BUY',
      type: 'LIMIT',
      size: 10,
      price: '800.00',
    });
    const before = await readSnapshot(USER_ID);

    const cancelled = await cancelOrder(withSnapshots, limit.body.id as number);

    expect(cancelled.body.status).toBe('CANCELLED');
    expect(await readSnapshot(USER_ID)).toEqual(before);
    await expectSameBalances();
  });

  it('two concurrent orders give the same result as without snapshots (O-s5)', async () => {
    // Same numbers as the concurrency test: $627,500 available covers 3 of these, not 4.
    const order = { instrumentId: GGAL, side: 'BUY', type: 'MARKET', amount: '200000.00' };

    const responses = await Promise.all(Array.from({ length: 5 }, () => placeOrder(withSnapshots, order)));

    expect(responses.map((response) => response.body.status).sort()).toEqual([
      'FILLED',
      'FILLED',
      'FILLED',
      'REJECTED',
      'REJECTED',
    ]);
    await expectSameBalances();
  });
});

describe('balance snapshot · off or missing', () => {
  it('off, the tables exist but are never written', async () => {
    await placeOrder(fullHistory, { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 });
    await request(fullHistory).get(`/api/v1/portfolio/${USER_ID}`);

    expect(await snapshotCount()).toBe(0);
  });

  it('tables dropped while the API runs: orders and portfolios keep working from the full history', async () => {
    await placeOrder(withSnapshots, { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 });
    await snapshotMigration.down(queryRunner);
    expect(await balanceSnapshotTablesExist(dataSource)).toBe(false);

    const placed = await placeOrder(withSnapshots, { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 });
    const [fromSnapshotServer, fromHistory] = await Promise.all([
      request(withSnapshots).get(`/api/v1/portfolio/${USER_ID}`),
      request(fullHistory).get(`/api/v1/portfolio/${USER_ID}`),
    ]);

    expect(placed.status).toBe(201);
    expect(placed.body.status).toBe('FILLED');
    expect(fromSnapshotServer.status).toBe(200);
    expect(fromSnapshotServer.body).toEqual(fromHistory.body);
  });
});
