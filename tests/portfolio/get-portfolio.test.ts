import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import { portfolioResponseSchema } from '../../src/presentation/portfolio/portfolio-response.schema';
import { createServer } from '../../src/presentation/server';
import { errorResponseSchema, invalidRequestResponseSchema } from '../../src/presentation/response-formats';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';
import { PAMP } from '../fixtures/seed';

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

function getPortfolio(userId: string | number) {
  return request(server).get(`/api/v1/portfolio/${userId}`);
}

function placeOrder(body: object) {
  return postOrder(server, { userId: 1, instrumentId: PAMP, ...body });
}

describe('GET /api/v1/portfolio/:userId', () => {
  it('user 1 from the fresh seed (P-s1 · P-s2 · P-s3 · P-s4 · S-s4)', async () => {
    const response = await getPortfolio(1);

    expect(response.status).toBe(200);
    portfolioResponseSchema.parse(response.body);
    expect(response.body).toEqual({
      totalValue: '889756.00',
      availableCash: '627500.00',
      positions: [
        {
          instrumentId: 31,
          ticker: 'BMA',
          name: 'Banco Macro S.A.',
          quantity: -10,
          availableQuantity: -10,
          avgPrice: '1540.00',
          lastPrice: '1502.80',
          marketValue: '-15028.00',
          gain: null,
          totalReturnPct: null,
          dailyReturnPct: '-1.15',
        },
        {
          instrumentId: 54,
          ticker: 'METR',
          name: 'MetroGAS S.A.',
          quantity: 500,
          availableQuantity: 500,
          avgPrice: '250.00',
          lastPrice: '229.50',
          marketValue: '114750.00',
          gain: '-10250.00',
          totalReturnPct: '-8.20',
          dailyReturnPct: '-1.08',
        },
        {
          instrumentId: 47,
          ticker: 'PAMP',
          name: 'Pampa Holding S.A.',
          quantity: 40,
          availableQuantity: 40,
          avgPrice: '930.00',
          lastPrice: '925.85',
          marketValue: '37034.00',
          gain: '-166.00',
          totalReturnPct: '-0.45',
          dailyReturnPct: '0.44',
        },
      ],
    });
  });

  it('a user without orders has nothing', async () => {
    const response = await getPortfolio(2);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ totalValue: '0.00', availableCash: '0.00', positions: [] });
  });

  it('an unknown user → 404 (U-s1)', async () => {
    const response = await getPortfolio(999);

    expect(response.status).toBe(404);
    errorResponseSchema.parse(response.body);
    expect(response.body).toEqual({ error: 'User not found' });
  });

  it.each(['abc', '0', '1.5', '99999999999'])('an invalid userId (%s) → 400', async (userId) => {
    const response = await getPortfolio(userId);

    expect(response.status).toBe(400);
    invalidRequestResponseSchema.parse(response.body);
    expect(response.body.fields).toEqual([expect.objectContaining({ field: 'userId' })]);
  });

  it('a NEW LIMIT SELL leaves the quantity but not the available quantity (availableQuantity)', async () => {
    await placeOrder({ side: 'SELL', type: 'LIMIT', size: 15, price: '990.00' });

    const pamp = (await getPortfolio(1)).body.positions.find(
      (position: { ticker: string }) => position.ticker === 'PAMP',
    );

    expect(pamp).toMatchObject({ quantity: 40, availableQuantity: 25 });
  });

  it('a NEW LIMIT BUY lowers the available cash but not the total value (P-s2)', async () => {
    await placeOrder({ side: 'BUY', type: 'LIMIT', size: 100, price: '900.00' });

    const response = await getPortfolio(1);

    expect(response.body).toMatchObject({ availableCash: '537500.00', totalValue: '889756.00' });
  });

  it('a MARKET BUY updates the quantity and the weighted average price (S-s4)', async () => {
    await placeOrder({ side: 'BUY', type: 'MARKET', size: 10 });

    const response = await getPortfolio(1);
    const pamp = response.body.positions.find((position: { ticker: string }) => position.ticker === 'PAMP');

    // (50 × 930 + 10 × 925.85) / 60 = 929.308…
    expect(pamp).toMatchObject({ quantity: 50, avgPrice: '929.31', marketValue: '46292.50' });
    expect(response.body.totalValue).toBe('889756.00');
  });

  it('with two prices on the same day, the latest row wins', async () => {
    // Possible without the optional UNIQUE; id DESC breaks the tie.
    await dataSource.query(
      `INSERT INTO marketdata (instrumentid, date, close, previousclose) VALUES ($1, '2023-07-14', 930.00, 921.80)`,
      [PAMP],
    );

    const pamp = (await getPortfolio(1)).body.positions.find(
      (position: { ticker: string }) => position.ticker === 'PAMP',
    );

    expect(pamp).toMatchObject({ lastPrice: '930.00', marketValue: '37200.00' });
  });
});
