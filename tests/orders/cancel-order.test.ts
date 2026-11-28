import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import type { StoredOrder } from '../../src/domain/order';
import { TypeOrmOrderStore } from '../../src/infrastructure/typeorm-order-store';
import { orderResponseSchema } from '../../src/presentation/orders/order-response.schema';
import { createServer } from '../../src/presentation/server';
import { errorResponseSchema, invalidRequestResponseSchema } from '../../src/presentation/response-formats';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';
import { LOMA, PAMP } from '../fixtures/seed';

// Order ids from db/database.sql, all from user 1.
const USER_ID = 1;
const OTHER_USER_ID = 2;
const FILLED_CASH_IN = 1;
const CANCELLED_LIMIT_BUY = 3;
const NEW_LIMIT_BUY_LOMA = 5; // 50 × 710.00 = 35,500 reserved
const REJECTED_MARKET_SELL = 6;
const NEW_LIMIT_BUY_BMA = 7; // 60 × 1,500.00 = 90,000 reserved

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

afterEach(() => {
  jest.restoreAllMocks();
});

function cancelOrder(orderId: string | number, body: object = { userId: USER_ID }) {
  return request(server).post(`/api/v1/orders/${orderId}/cancel`).send(body);
}

async function storedStatus(orderId: number): Promise<string> {
  const [{ status }] = await dataSource.query('SELECT status FROM orders WHERE id = $1', [orderId]);
  return status;
}

async function availableCash(): Promise<string> {
  const response = await request(server).get(`/api/v1/portfolio/${USER_ID}`);
  return response.body.availableCash;
}

describe("POST /api/v1/orders/:id/cancel · cancels the owner's NEW order (O6)", () => {
  it('returns the order as CANCELLED and stores it', async () => {
    const response = await cancelOrder(NEW_LIMIT_BUY_LOMA);

    expect(response.status).toBe(200);
    orderResponseSchema.parse(response.body);
    expect(response.body).toEqual({
      id: NEW_LIMIT_BUY_LOMA,
      instrumentId: LOMA,
      side: 'BUY',
      type: 'LIMIT',
      size: 50,
      price: '710.00',
      status: 'CANCELLED',
      datetime: '2023-07-12T15:14:20.000Z',
    });
    expect(await storedStatus(NEW_LIMIT_BUY_LOMA)).toBe('CANCELLED');
  });

  it('releases the cash a LIMIT BUY reserved (S-s2)', async () => {
    expect(await availableCash()).toBe('627500.00');

    await cancelOrder(NEW_LIMIT_BUY_LOMA);
    expect(await availableCash()).toBe('663000.00');

    await cancelOrder(NEW_LIMIT_BUY_BMA);
    expect(await availableCash()).toBe('753000.00');
  });

  it('releases the shares a LIMIT SELL reserved (S-s2)', async () => {
    const pampQuantity = async () => {
      const response = await request(server).get(`/api/v1/portfolio/${USER_ID}`);
      return response.body.positions.find((position: { instrumentId: number }) => position.instrumentId === PAMP)
        .availableQuantity;
    };
    const limitSell = await postOrder(server, {
      userId: USER_ID,
      instrumentId: PAMP,
      side: 'SELL',
      type: 'LIMIT',
      size: 10,
      price: '990.00',
    });
    expect(limitSell.body.status).toBe('NEW');
    expect(await pampQuantity()).toBe(30);

    const response = await cancelOrder(limitSell.body.id);

    expect(response.status).toBe(200);
    expect(await pampQuantity()).toBe(40);
  });
});

describe('POST /api/v1/orders/:id/cancel · repeating a cancel returns the order', () => {
  it('twice → 200 and 200', async () => {
    const first = await cancelOrder(NEW_LIMIT_BUY_LOMA);
    const second = await cancelOrder(NEW_LIMIT_BUY_LOMA);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it('an order that was already CANCELLED in the seed → 200', async () => {
    const response = await cancelOrder(CANCELLED_LIMIT_BUY);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: CANCELLED_LIMIT_BUY, status: 'CANCELLED', price: '920.00' });
  });

  it('5 at the same time → five 200, and exactly one UPDATE changed the row', async () => {
    const cancelIfNew = jest.spyOn(TypeOrmOrderStore.prototype, 'cancelIfNew');

    const responses = await Promise.all(Array.from({ length: 5 }, () => cancelOrder(NEW_LIMIT_BUY_BMA)));

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect(responses.every((response) => response.body.status === 'CANCELLED')).toBe(true);
    const updates = await Promise.all(
      cancelIfNew.mock.results.map((result) => result.value as Promise<StoredOrder | null>),
    );
    expect(updates).toHaveLength(5);
    expect(updates.filter((cancelled) => cancelled !== null)).toHaveLength(1);
  });
});

describe('POST /api/v1/orders/:id/cancel · errors', () => {
  it.each([
    ['FILLED', FILLED_CASH_IN, 'FILLED'],
    ['REJECTED', REJECTED_MARKET_SELL, 'REJECTED'],
  ])('a %s order → 409, unchanged', async (_case, orderId, status) => {
    const response = await cancelOrder(orderId);

    expect(response.status).toBe(409);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error: 'Only NEW orders can be cancelled' });
    expect(await storedStatus(orderId)).toBe(status);
  });

  it("another user's order → 404, and it stays NEW", async () => {
    const response = await cancelOrder(NEW_LIMIT_BUY_LOMA, { userId: OTHER_USER_ID });

    expect(response.status).toBe(404);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error: 'Order not found' });
    expect(await storedStatus(NEW_LIMIT_BUY_LOMA)).toBe('NEW');
  });

  it("an order that doesn't exist → 404", async () => {
    const response = await cancelOrder(9999);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Order not found' });
  });

  it.each([
    ['a non-numeric id', 'abc', { userId: USER_ID }, 'id'],
    ['id 0', 0, { userId: USER_ID }, 'id'],
    ['a negative id', -1, { userId: USER_ID }, 'id'],
    ['an id beyond INT', 2147483648, { userId: USER_ID }, 'id'],
    ['no userId', NEW_LIMIT_BUY_LOMA, {}, 'userId'],
    ['userId as a string', NEW_LIMIT_BUY_LOMA, { userId: '1' }, 'userId'],
    ['an unknown field', NEW_LIMIT_BUY_LOMA, { userId: USER_ID, reason: 'changed my mind' }, 'reason'],
  ])('%s → 400, unchanged', async (_case, orderId, body, field) => {
    const response = await cancelOrder(orderId, body);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Invalid request');
    expect(response.body.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field })]));
    expect(await storedStatus(NEW_LIMIT_BUY_LOMA)).toBe('NEW');
  });

  it('no body at all → 400 naming userId', async () => {
    const response = await request(server).post(`/api/v1/orders/${NEW_LIMIT_BUY_LOMA}/cancel`);

    expect(response.status).toBe(400);
    invalidRequestResponseSchema.parse(response.body);
    expect(response.body.fields).toEqual([expect.objectContaining({ field: 'userId' })]);
  });

  it('shares the rate limit with placing orders: the 21st write in a minute → 429', async () => {
    for (let requestNumber = 1; requestNumber <= 10; requestNumber += 1) {
      expect((await postOrder(server, {})).status).toBe(400);
      expect((await cancelOrder(9999)).status).toBe(404);
    }

    const limited = await cancelOrder(NEW_LIMIT_BUY_LOMA);

    expect(limited.status).toBe(429);
    errorResponseSchema.parse(limited.body);
    expect(limited.body).toEqual({ error: 'Too many requests' });
    expect(await storedStatus(NEW_LIMIT_BUY_LOMA)).toBe('NEW');
  });
});
