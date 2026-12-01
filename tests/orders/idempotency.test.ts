import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import { idempotencyTableExists } from '../../src/infrastructure/idempotency-table';
import { TypeOrmOrderStore } from '../../src/infrastructure/typeorm-order-store';
import { orderResponseSchema } from '../../src/presentation/orders/order-response.schema';
import { errorResponseSchema } from '../../src/presentation/response-formats';
import { countIdempotencyKeys, countOrders, resetDatabase } from '../helpers/database';
import { createApiServer } from '../helpers/server';
import { newIdempotencyKey, postOrder } from '../helpers/orders';

// Ids from db/database.sql. The seed has 11 orders; user 1 starts with $627,500 available.
const SEED_ORDERS = 11;
const USER_ID = 1;
const OTHER_USER_ID = 2;
const MISSING_ID = 999;
const PGR = 3; // no market data
const PAMP = 47; // latest close 925.85
const ARS = 66; // MONEDA

const marketBuy = { userId: USER_ID, instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 };

let server: Express;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  server = createApiServer(dataSource, { idempotencyTableExists: true });
});

afterEach(() => {
  jest.restoreAllMocks();
});

function postWithoutKey(body: object) {
  return request(server).post('/api/v1/orders').send(body);
}

async function storedKeyOrderId(key: string): Promise<number> {
  const [{ orderid }] = await dataSource.query('SELECT orderid FROM idempotency_keys WHERE userid = $1 AND key = $2', [
    USER_ID,
    key,
  ]);
  return orderid;
}

describe('POST /api/v1/orders · Idempotency-Key header → 400, nothing stored', () => {
  it.each([
    ['missing', () => postWithoutKey(marketBuy), 'Required header'],
    [
      'sent twice',
      // superagent types allow an array only for Cookie, but it hands the array to Node, which sends two lines.
      () =>
        request(server)
          .post('/api/v1/orders')
          .set('Idempotency-Key', ['first', 'second'] as unknown as string)
          .send(marketBuy),
      'Send exactly one Idempotency-Key',
    ],
    ['empty', () => postOrder(server, marketBuy, ''), 'Expected 1 to 255 printable ASCII characters'],
    ['empty between quotes', () => postOrder(server, marketBuy, '""'), 'Expected 1 to 255 printable ASCII characters'],
    [
      '256 characters',
      () => postOrder(server, marketBuy, 'k'.repeat(256)),
      'Expected 1 to 255 printable ASCII characters',
    ],
  ])('%s', async (_case, send, message) => {
    const response = await send();

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid request', fields: [{ field: 'Idempotency-Key', message }] });
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS);
  });

  it('a missing key and an invalid body are reported together', async () => {
    const response = await postWithoutKey({ ...marketBuy, size: 0 });

    expect(response.status).toBe(400);
    expect(response.body.fields.map((field: { field: string }) => field.field)).toEqual(['Idempotency-Key', 'size']);
  });

  it('255 characters are accepted', async () => {
    const response = await postOrder(server, marketBuy, 'k'.repeat(255));

    expect(response.status).toBe(201);
  });
});

describe('POST /api/v1/orders · same key and same request → the original order', () => {
  it('returns the same 201 and body, with Idempotent-Replayed, and stores one order', async () => {
    const key = newIdempotencyKey();

    const first = await postOrder(server, marketBuy, key);
    const second = await postOrder(server, marketBuy, key);

    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    orderResponseSchema.parse(second.body);
    expect(second.body).toEqual(first.body);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });

  it("the key with or without the draft's quotes is the same key", async () => {
    const first = await postOrder(server, marketBuy, '"order-pamp-001"');
    const second = await postOrder(server, marketBuy, 'order-pamp-001');

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
  });

  it('fields in another order and 10000 vs 10000.00 are the same request', async () => {
    const key = newIdempotencyKey();

    const first = await postOrder(
      server,
      { userId: USER_ID, instrumentId: PAMP, side: 'BUY', type: 'MARKET', amount: '10000' },
      key,
    );
    const second = await postOrder(
      server,
      { amount: '10000.00', type: 'MARKET', side: 'BUY', instrumentId: PAMP, userId: USER_ID },
      key,
    );

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });

  it.each([
    ['INSUFFICIENT_CASH', { ...marketBuy, size: 1000 }],
    ['NO_MARKET_PRICE', { ...marketBuy, instrumentId: PGR }],
    ['ZERO_SHARES', { userId: USER_ID, instrumentId: PAMP, side: 'BUY', type: 'MARKET', amount: '500.00' }],
  ])('a REJECTED order (%s) stores its key and replays its reason', async (reason, body) => {
    const key = newIdempotencyKey();

    const first = await postOrder(server, body, key);
    const second = await postOrder(server, body, key);

    expect(first.body).toMatchObject({ status: 'REJECTED', reason });
    expect(await countIdempotencyKeys(dataSource)).toBe(1);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });

  it('replays the first body even if the order changed since (NEW, then cancelled)', async () => {
    const key = newIdempotencyKey();
    const limitBuy = { ...marketBuy, type: 'LIMIT', price: '900.00' };
    const first = await postOrder(server, limitBuy, key);
    await request(server).post(`/api/v1/orders/${first.body.id}/cancel`).send({ userId: USER_ID });

    const second = await postOrder(server, limitBuy, key);

    expect(first.body.status).toBe('NEW');
    expect(second.body).toEqual(first.body);
  });

  it('5 at the same time → five 201 with the same order, four of them replays', async () => {
    const key = newIdempotencyKey();

    const responses = await Promise.all(Array.from({ length: 5 }, () => postOrder(server, marketBuy, key)));

    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
    expect(responses.filter((response) => response.headers['idempotent-replayed'] === 'true')).toHaveLength(4);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });
});

describe('POST /api/v1/orders · when the key creates a new order', () => {
  it('same key with another request → 422, nothing stored', async () => {
    const key = newIdempotencyKey();
    await postOrder(server, marketBuy, key);

    const response = await postOrder(server, { ...marketBuy, size: 11 }, key);

    expect(response.status).toBe(422);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error: 'Idempotency-Key was already used with a different request' });
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });

  it('the same key from another user is another key', async () => {
    const key = newIdempotencyKey();

    const first = await postOrder(server, marketBuy, key);
    const second = await postOrder(server, { ...marketBuy, userId: OTHER_USER_ID }, key);

    expect(second.headers['idempotent-replayed']).toBeUndefined();
    expect(second.body.id).not.toBe(first.body.id);
    expect(await countIdempotencyKeys(dataSource)).toBe(2);
  });

  it('what creates nothing (400, 404, BUY on ARS) stores no key', async () => {
    const key = newIdempotencyKey();

    expect((await postOrder(server, { ...marketBuy, size: 0 }, key)).status).toBe(400);
    expect((await postOrder(server, { ...marketBuy, userId: MISSING_ID }, key)).status).toBe(404);
    expect((await postOrder(server, { ...marketBuy, instrumentId: MISSING_ID }, key)).status).toBe(404);
    expect((await postOrder(server, { ...marketBuy, instrumentId: ARS }, key)).status).toBe(400);
    expect(await countIdempotencyKeys(dataSource)).toBe(0);

    const valid = await postOrder(server, marketBuy, key);
    expect(valid.status).toBe(201);
    expect(valid.headers['idempotent-replayed']).toBeUndefined();
  });

  it('a key older than 24 h is taken over by the new order', async () => {
    const key = newIdempotencyKey();
    const first = await postOrder(server, marketBuy, key);
    await dataSource.query("UPDATE idempotency_keys SET createdat = createdat - interval '25 hours'");

    const second = await postOrder(server, marketBuy, key);

    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBeUndefined();
    expect(second.body.id).toBe(first.body.id + 1);
    expect(await storedKeyOrderId(key)).toBe(second.body.id);
    expect(await countIdempotencyKeys(dataSource)).toBe(1);
  });
});

describe('POST /api/v1/orders · two inserts racing for the same key (primary key 23505)', () => {
  // The spy hides the stored key inside the lock, as if another transaction had not committed yet.
  it.each([
    ['the same request → the original order', marketBuy, 201],
    ['another request → 422', { ...marketBuy, size: 11 }, 422],
  ])('%s', async (_case, secondBody, status) => {
    const key = newIdempotencyKey();
    const first = await postOrder(server, marketBuy, key);
    const findIdempotencyEntry = jest.spyOn(TypeOrmOrderStore.prototype, 'findIdempotencyEntry');
    findIdempotencyEntry.mockResolvedValueOnce(null);

    const second = await postOrder(server, secondBody, key);

    expect(second.status).toBe(status);
    if (status === 201) {
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body).toEqual(first.body);
    }
    expect(findIdempotencyEntry).toHaveBeenCalledTimes(2);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS + 1);
  });
});

describe('POST /api/v1/orders · without idempotency_keys → 501, nothing stored', () => {
  const unavailable = { error: 'Placing orders is unavailable: the idempotency_keys table is missing' };

  it('checked at startup: orders answer 501, cancelling still works', async () => {
    await dataSource.query('DROP TABLE idempotency_keys');
    const withoutTable = createApiServer(dataSource, {
      idempotencyTableExists: await idempotencyTableExists(dataSource),
    });

    const placed = await postOrder(withoutTable, marketBuy);
    const cancelled = await request(withoutTable).post('/api/v1/orders/5/cancel').send({ userId: USER_ID });

    expect(placed.status).toBe(501);
    errorResponseSchema.parse(placed.body);
    expect(placed.body).toEqual(unavailable);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS);
    expect(cancelled.status).toBe(200);
  });

  it('dropped while the API runs: 42P01 → 501', async () => {
    await dataSource.query('DROP TABLE idempotency_keys');

    const response = await postOrder(server, marketBuy);

    expect(response.status).toBe(501);
    expect(response.body).toEqual(unavailable);
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS);
  });

  it('the startup check sees the table', async () => {
    expect(await idempotencyTableExists(dataSource)).toBe(true);
  });
});

describe('POST /api/v1/orders · lock timeout', () => {
  it('another transaction holding the user lock → 503 with Retry-After, without the Postgres message', async () => {
    const holder = dataSource.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [USER_ID]);
    try {
      const response = await postOrder(server, marketBuy);

      expect(response.status).toBe(503);
      errorResponseSchema.parse(response.body);
      expect(response.headers['retry-after']).toBe('1');
      expect(response.body).toEqual({ error: 'Orders are busy, try again' });
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
    }
    expect(await countOrders(dataSource)).toBe(SEED_ORDERS);
  });
});
