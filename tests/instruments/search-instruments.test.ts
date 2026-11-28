import type { Express } from 'express';
import request from 'supertest';
import { dataSource } from '../../src/data/data-source';
import { instrumentsResponseSchema } from '../../src/presentation/instruments/instruments-response.schema';
import { createServer } from '../../src/presentation/server';
import { invalidRequestResponseSchema } from '../../src/presentation/response-formats';
import { resetDatabase } from '../helpers/database';

// db/database.sql has 66 instruments: 65 stocks and ARS (MONEDA).
const STOCK_COUNT = 65;

let server: Express;

beforeAll(async () => {
  await dataSource.initialize();
  await resetDatabase(dataSource);
  server = createServer(dataSource, { idempotencyTableExists: true });
});

afterAll(async () => {
  await dataSource.destroy();
});

// The raw query string is sent as-is, so each case controls its own encoding.
function search(queryString: string) {
  return request(server).get(`/api/v1/instruments${queryString}`);
}

function tickers(body: { ticker: string }[]): string[] {
  return body.map((instrument) => instrument.ticker);
}

describe('GET /api/v1/instruments', () => {
  it('finds by ticker, with the latest close and the daily return', async () => {
    const response = await search('?q=pamp');

    expect(response.status).toBe(200);
    instrumentsResponseSchema.parse(response.body);
    expect(response.body).toEqual([
      { id: 47, ticker: 'PAMP', name: 'Pampa Holding S.A.', lastPrice: '925.85', dailyReturnPct: '0.44' },
    ]);
  });

  it.each(['PAMPA', 'pampa', 'pampa%20HOLDING'])('finds by name, ignoring case (%s) (I-s2)', async (query) => {
    const response = await search(`?q=${query}`);

    expect(tickers(response.body)).toEqual(['PAMP']);
  });

  it('a partial match returns every hit, ordered by ticker', async () => {
    const response = await search('?q=banco');

    expect(response.body).toEqual([
      { id: 22, ticker: 'BBAR', name: 'Banco Frances', lastPrice: '1038.10', dailyReturnPct: '-0.87' },
      { id: 28, ticker: 'BHIP', name: 'Banco Hipotecario S.A.', lastPrice: '33.40', dailyReturnPct: '-3.47' },
      { id: 31, ticker: 'BMA', name: 'Banco Macro S.A.', lastPrice: '1502.80', dailyReturnPct: '-1.15' },
      { id: 19, ticker: 'BPAT', name: 'Banco Patagonia', lastPrice: '279.00', dailyReturnPct: '-3.46' },
    ]);
  });

  it.each(['', '?q=', '?q=%20%20'])(
    'an empty query (%s) returns every stock and no ARS (I-s3)',
    async (queryString) => {
      const response = await search(queryString);

      expect(response.status).toBe(200);
      expect(response.body).toHaveLength(STOCK_COUNT);
      expect(tickers(response.body)).not.toContain('ARS');
    },
  );

  it.each(['ars', 'pesos'])('never returns ARS (%s) (I-s3)', async (query) => {
    const response = await search(`?q=${query}`);

    expect(response.status).toBe(200);
    expect(tickers(response.body)).not.toContain('ARS');
  });

  it('an instrument without market data has null price and return', async () => {
    const response = await search('?q=pgr');

    expect(response.body).toEqual([
      { id: 3, ticker: 'PGR', name: 'Phoenix Global Resources', lastPrice: null, dailyReturnPct: null },
    ]);
  });

  it.each([
    ['%', '?q=%25'],
    ['_', '?q=_'],
    ['\\', '?q=%5C'],
    // Unescaped, \a would turn into a plain "a" and match almost every name.
    ['\\a', '?q=%5Ca'],
  ])('a wildcard or backslash (%s) is matched as plain text', async (_case, queryString) => {
    const response = await search(queryString);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it('trims the query', async () => {
    const response = await search('?q=%20pamp%20');

    expect(tickers(response.body)).toEqual(['PAMP']);
  });

  it.each([
    ['a query over 50 characters', `?q=${'a'.repeat(51)}`],
    ['a repeated q', '?q=a&q=b'],
  ])('%s → 400', async (_case, queryString) => {
    const response = await search(queryString);

    expect(response.status).toBe(400);
    invalidRequestResponseSchema.parse(response.body);
    expect(response.body.fields).toEqual([expect.objectContaining({ field: 'q' })]);
  });
});
