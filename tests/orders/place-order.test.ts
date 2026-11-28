import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import { orderResponseSchema } from '../../src/presentation/orders/order-response.schema';
import { createServer } from '../../src/presentation/server';
import { errorResponseSchema, invalidRequestResponseSchema } from '../../src/presentation/response-formats';
import { countOrders, resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';

// Ids from db/database.sql. User 1 starts with $627,500 available, 40 PAMP and −10 BMA.
const USER_ID = 1;
const MISSING_ID = 999;
const PGR = 3; // no market data
const BMA = 31;
const PAMP = 47; // latest close 925.85
const ARS = 66; // MONEDA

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

function placeOrder(body: object) {
  return postOrder(server, body);
}

const marketBuy = { userId: USER_ID, instrumentId: PAMP, side: 'BUY', type: 'MARKET' };

describe('POST /api/v1/orders · invalid requests → 400 (413 if too large), nothing stored', () => {
  it.each([
    ['neither size nor amount', { ...marketBuy }, 'size'],
    ['both size and amount', { ...marketBuy, size: 1, amount: '1000.00' }, 'size'],
    ['LIMIT without price', { ...marketBuy, type: 'LIMIT', size: 1 }, 'price'],
    ['MARKET with price', { ...marketBuy, size: 1, price: '900.00' }, 'price'],
    ['an unknown field', { ...marketBuy, size: 1, currency: 'ARS' }, 'currency'],
    ['size 0', { ...marketBuy, size: 0 }, 'size'],
    ['a negative size', { ...marketBuy, size: -5 }, 'size'],
    ['a fractional size', { ...marketBuy, size: 1.5 }, 'size'],
    ['an amount with 3 decimals', { ...marketBuy, amount: '1000.001' }, 'amount'],
    ['a price with 3 decimals', { ...marketBuy, type: 'LIMIT', size: 1, price: '900.001' }, 'price'],
    ['a price beyond NUMERIC(10,2)', { ...marketBuy, type: 'LIMIT', size: 1, price: '100000000.00' }, 'price'],
    ['an amount beyond NUMERIC(10,2)', { ...marketBuy, amount: '100000000.00' }, 'amount'],
    ['a price in exponent notation', { ...marketBuy, type: 'LIMIT', size: 1, price: '1e3' }, 'price'],
    ['a price without a leading digit', { ...marketBuy, type: 'LIMIT', size: 1, price: '.50' }, 'price'],
    ['an amount of 0', { ...marketBuy, amount: '0.00' }, 'amount'],
    ['a price of 0', { ...marketBuy, type: 'LIMIT', size: 1, price: '0.00' }, 'price'],
    ['an amount as a number', { ...marketBuy, amount: 1000 }, 'amount'],
    ['side CASH_IN (O1 · S3)', { ...marketBuy, side: 'CASH_IN', size: 1 }, 'side'],
  ])('%s', async (_case, body, field) => {
    const response = await placeOrder(body);

    expect(response.status).toBe(400);
    invalidRequestResponseSchema.parse(response.body);
    expect(response.body.error).toBe('Invalid request');
    expect(response.body.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field })]));
    expect(await countOrders(dataSource)).toBe(11);
  });

  it('BUY on ARS (O-s4)', async () => {
    const response = await placeOrder({ ...marketBuy, instrumentId: ARS, size: 1000 });

    expect(response.status).toBe(400);
    expect(response.body.fields).toEqual([expect.objectContaining({ field: 'instrumentId' })]);
    expect(await countOrders(dataSource)).toBe(11);
  });

  it('an amount worth more shares than orders.size can hold (INT)', async () => {
    // 99,999,999.99 / 0.01 = 9,999,999,999 shares > 2,147,483,647.
    const response = await placeOrder({ ...marketBuy, type: 'LIMIT', amount: '99999999.99', price: '0.01' });

    expect(response.status).toBe(400);
    expect(response.body.fields).toEqual([expect.objectContaining({ field: 'amount' })]);
    expect(await countOrders(dataSource)).toBe(11);
  });

  it('malformed JSON', async () => {
    const response = await request(server)
      .post('/api/v1/orders')
      .set('Content-Type', 'application/json')
      .send('{"userId": 1,');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Malformed request body' });
  });

  it('a body over 10 kb → 413', async () => {
    const response = await placeOrder({ ...marketBuy, size: 1, note: 'x'.repeat(11 * 1024) });

    expect(response.status).toBe(413);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error: 'Request body too large' });
    expect(await countOrders(dataSource)).toBe(11);
  });
});

describe('POST /api/v1/orders · unknown user or instrument → 404 (U-s1)', () => {
  it.each([
    ['user', { ...marketBuy, userId: MISSING_ID, size: 1 }, 'User not found'],
    ['instrument', { ...marketBuy, instrumentId: MISSING_ID, size: 1 }, 'Instrument not found'],
  ])('unknown %s', async (_case, body, error) => {
    const response = await placeOrder(body);

    expect(response.status).toBe(404);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error });
    expect(await countOrders(dataSource)).toBe(11);
  });
});

describe('POST /api/v1/orders · business rejections → 201 REJECTED, stored', () => {
  it('MARKET on an instrument without market data (O-s3)', async () => {
    const response = await placeOrder({ ...marketBuy, instrumentId: PGR, amount: '10000.00' });

    expect(response.status).toBe(201);
    orderResponseSchema.parse(response.body);
    expect(response.body).toMatchObject({ status: 'REJECTED', reason: 'NO_MARKET_PRICE', size: null, price: null });
    expect(await countOrders(dataSource)).toBe(12);
  });

  it('an amount too small for one share (O-s2)', async () => {
    const response = await placeOrder({ ...marketBuy, amount: '500.00' });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'REJECTED', reason: 'ZERO_SHARES', size: 0, price: '925.85' });
  });

  it('a BUY over the available cash (O5)', async () => {
    const response = await placeOrder({ ...marketBuy, size: 1000 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'REJECTED', reason: 'INSUFFICIENT_CASH' });
  });

  it('a BUY within the cash but over the available cash: NEW LIMIT BUYs reserve (S-s2)', async () => {
    // 700 × 925.85 = 648,095: less than the $753,000 of cash, more than the $627,500 available.
    const response = await placeOrder({ ...marketBuy, size: 700 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'REJECTED', reason: 'INSUFFICIENT_CASH' });
  });

  it.each([
    ['41 PAMP with 40 held', PAMP, 41],
    ['1 BMA with −10 held', BMA, 1],
  ])('a SELL of %s (O5)', async (_case, instrumentId, size) => {
    const response = await placeOrder({ ...marketBuy, side: 'SELL', instrumentId, size });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'REJECTED', reason: 'INSUFFICIENT_SHARES' });
  });

  it('a SELL of shares reserved by a NEW LIMIT SELL (S-s2)', async () => {
    const limitSell = await placeOrder({ ...marketBuy, side: 'SELL', type: 'LIMIT', size: 40, price: '990.00' });
    const marketSell = await placeOrder({ ...marketBuy, side: 'SELL', size: 1 });

    expect(limitSell.body).toMatchObject({ status: 'NEW', size: 40 });
    expect(marketSell.body).toMatchObject({ status: 'REJECTED', reason: 'INSUFFICIENT_SHARES' });
  });
});

describe('POST /api/v1/orders · accepted orders → 201', () => {
  it('MARKET by size fills at the latest close (O3), stored in UTC', async () => {
    const before = Date.now();
    const response = await placeOrder({ ...marketBuy, size: 10 });

    expect(response.status).toBe(201);
    orderResponseSchema.parse(response.body);
    expect(response.body).toEqual({
      id: 12,
      instrumentId: PAMP,
      side: 'BUY',
      type: 'MARKET',
      size: 10,
      price: '925.85',
      status: 'FILLED',
      datetime: expect.stringMatching(/Z$/),
    });
    expect(Date.parse(response.body.datetime)).toBeGreaterThanOrEqual(before - 1000);

    // The row holds the same wall-clock time as the response, whatever the machine's time zone.
    const [row] = await dataSource.query(
      `SELECT size, price::text AS price, status, to_char(datetime, 'YYYY-MM-DD"T"HH24:MI:SS') AS stored FROM orders WHERE id = $1`,
      [response.body.id],
    );
    expect(row).toEqual({ size: 10, price: '925.85', status: 'FILLED', stored: response.body.datetime.slice(0, 19) });
  });

  it('MARKET by amount converts at the close (O-s1)', async () => {
    const response = await placeOrder({ ...marketBuy, amount: '10000.00' });

    expect(response.body).toMatchObject({ status: 'FILLED', size: 10, price: '925.85' });
  });

  it('LIMIT by amount converts at the limit price and waits as NEW (O4 · O-s1)', async () => {
    const response = await placeOrder({ ...marketBuy, type: 'LIMIT', amount: '10000.00', price: '900.00' });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: 'NEW', size: 11, price: '900.00' });
  });

  it('LIMIT works on an instrument without market data (O-s3)', async () => {
    const response = await placeOrder({ ...marketBuy, instrumentId: PGR, type: 'LIMIT', size: 10, price: '100.00' });

    expect(response.body).toMatchObject({ status: 'NEW', size: 10, price: '100.00' });
  });

  it('a SELL of held shares fills', async () => {
    const response = await placeOrder({ ...marketBuy, side: 'SELL', size: 40 });

    expect(response.body).toMatchObject({ status: 'FILLED', size: 40, price: '925.85' });
  });
});

describe('POST /api/v1/orders · rate limit', () => {
  it('answers 429 after 20 requests in a minute', async () => {
    for (let requestNumber = 1; requestNumber <= 20; requestNumber += 1) {
      const response = await placeOrder({});
      expect(response.status).toBe(400);
    }

    const limited = await placeOrder({});

    expect(limited.status).toBe(429);
    errorResponseSchema.parse(limited.body);
    expect(limited.body).toEqual({ error: 'Too many requests' });
    expect(limited.headers['ratelimit-policy']).toBeDefined();
  });
});

describe('unknown routes', () => {
  it('answer 404 as JSON', async () => {
    const response = await request(server).get('/api/v1/nothing-here');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Not found' });
  });
});
