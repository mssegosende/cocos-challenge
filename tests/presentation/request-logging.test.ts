import type { Express } from 'express';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { dataSource } from '../../src/data/data-source';
import { PlaceOrder } from '../../src/domain/use-cases/place-order';
import { errorResponseSchema } from '../../src/presentation/response-formats';
import { createServer } from '../../src/presentation/server';
import { createLogger } from '../../src/shared/logger';
import { resetDatabase } from '../helpers/database';
import { postOrder } from '../helpers/orders';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FILLED_CASH_IN = 1; // order 1 in db/database.sql

let lines: string[];
let server: Express;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  lines = [];
  server = serverOn(dataSource);
});

function serverOn(source: DataSource): Express {
  return createServer(source, {
    idempotencyTableExists: true,
    logger: createLogger({ write: (line) => lines.push(line) }),
  });
}

// The line is written when the response closes, which can land just after supertest gets the response.
async function logEntries(expected: number): Promise<Record<string, unknown>[]> {
  for (let attempt = 0; attempt < 40 && lines.length < expected; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('request logging · one JSON line per request', () => {
  it('has the request id, method, route pattern, status and duration', async () => {
    const response = await request(server).get('/api/v1/portfolio/1');

    const [entry] = await logEntries(1);
    expect(entry).toEqual({
      time: expect.any(String) as string,
      level: 'info',
      msg: 'request',
      requestId: response.headers['x-request-id'],
      method: 'GET',
      route: '/api/v1/portfolio/:userId',
      status: 200,
      durationMs: expect.any(Number) as number,
    });
    expect(response.headers['x-request-id']).toMatch(UUID);
  });

  it('keeps the full route pattern when the response comes from the error handler (409)', async () => {
    await request(server).post(`/api/v1/orders/${FILLED_CASH_IN}/cancel`).send({ userId: 1 });

    const [entry] = await logEntries(1);
    expect(entry).toMatchObject({ method: 'POST', route: '/api/v1/orders/:id/cancel', status: 409 });
  });

  it('never logs the query string, the body or a header other than the request id', async () => {
    await request(server).get('/api/v1/instruments?q=pampa');
    await postOrder(server, { userId: 1, instrumentId: 47, side: 'BUY', type: 'MARKET', amount: '12345.67' }, 'key-77');

    const entries = await logEntries(2);
    expect(entries.map((entry) => entry.route)).toEqual(['/api/v1/instruments', '/api/v1/orders']);
    const everything = lines.join('\n');
    expect(everything).not.toContain('pampa');
    expect(everything).not.toContain('12345.67');
    expect(everything).not.toContain('key-77');
  });

  it('an unknown route → route null, status 404', async () => {
    await request(server).get('/api/v1/nothing-here/42');

    const [entry] = await logEntries(1);
    expect(entry).toMatchObject({ route: null, status: 404 });
  });

  it.each([
    ['malformed JSON → 400', '{"userId": 1, "amount": "4321.09",', 400],
    ['a body over 10 kb → 413', JSON.stringify({ userId: 1, note: 'body-marker-'.repeat(1000) }), 413],
  ])('%s: express.json rejects it before any route, and it still gets its line', async (_case, body, status) => {
    const response = await request(server)
      .post('/api/v1/orders')
      .set('Content-Type', 'application/json')
      .set('Idempotency-Key', 'key-for-a-bad-body')
      .send(body);

    const [entry] = await logEntries(1);
    expect(response.status).toBe(status);
    expect(entry).toMatchObject({ route: null, status, requestId: response.headers['x-request-id'] });
    expect(response.headers['x-request-id']).toMatch(UUID);
    const line = lines.join('\n');
    expect(line).not.toContain('4321.09');
    expect(line).not.toContain('body-marker');
    expect(line).not.toContain('key-for-a-bad-body');
  });

  it('a client that cuts the connection before the answer → aborted: true, status null', async () => {
    // Another transaction holds user 1's lock, so the order waits (up to the 2 s lock timeout) while the client leaves.
    const holder = dataSource.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    await holder.query('SELECT id FROM users WHERE id = 1 FOR UPDATE');
    // Calls through: it only keeps the promise of the order the client is about to abandon.
    const placeOrderCalls = jest.spyOn(PlaceOrder.prototype, 'execute');
    try {
      const cut = postOrder(server, { userId: 1, instrumentId: 47, side: 'BUY', type: 'MARKET', size: 1 }).timeout(200);
      await expect(cut).rejects.toThrow(/Timeout/);

      const [entry] = await logEntries(1);
      expect(entry).toMatchObject({ route: '/api/v1/orders', aborted: true, status: null });
    } finally {
      await holder.rollbackTransaction();
      await holder.release();
      // The client left, but the server is still placing the order: wait until its transaction has ended, or the next
      // test's DROP TABLE deadlocks with it. Without the call, allSettled([]) would resolve at once and wait for nothing.
      expect(placeOrderCalls).toHaveBeenCalledTimes(1);
      await Promise.allSettled(placeOrderCalls.mock.results.map((result) => result.value as Promise<unknown>));
      placeOrderCalls.mockRestore();
    }
  });
});

describe('request logging · x-request-id', () => {
  it('a valid one is returned and logged as sent', async () => {
    const response = await request(server).get('/api/v1/portfolio/1').set('X-Request-Id', 'demo-123');

    const [entry] = await logEntries(1);
    expect(response.headers['x-request-id']).toBe('demo-123');
    expect(entry.requestId).toBe('demo-123');
  });

  it.each([
    ['65 characters', 'r'.repeat(65)],
    ['a space', 'demo 123'],
    ['markup', '<script>'],
    // superagent types allow an array only for Cookie, but it hands the array to Node, which sends two lines.
    ['sent twice', ['first', 'second'] as unknown as string],
  ])('one with %s is replaced by a new UUID', async (_case, sent) => {
    const response = await request(server).get('/api/v1/portfolio/1').set('X-Request-Id', sent);

    const [entry] = await logEntries(1);
    expect(response.headers['x-request-id']).toMatch(UUID);
    expect(entry.requestId).toBe(response.headers['x-request-id']);
  });
});

describe('request logging · errors and health', () => {
  it('a 500 logs its code with the same request id, never the Postgres message', async () => {
    await dataSource.query('DROP TABLE marketdata');

    const response = await request(server).get('/api/v1/instruments?q=banco');

    const entries = await logEntries(2);
    expect(response.status).toBe(500);
    errorResponseSchema.parse(response.body);
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: 'error',
        msg: 'unhandled error',
        requestId: response.headers['x-request-id'],
        code: '42P01',
      }),
    );
    expect(lines.join('\n')).not.toContain('marketdata');
  });

  it('a healthy health check leaves no line: Docker calls it every 10 s', async () => {
    const response = await request(server).get('/api/health');

    const entries = await logEntries(1);
    expect(response.status).toBe(200);
    expect(entries).toEqual([]);
  });

  it('a health check the client cuts before the answer is logged, with status null', async () => {
    let answerQuery: () => void = () => undefined;
    const queryAnswered = new Promise<unknown[]>((resolve) => {
      answerQuery = () => resolve([]);
    });
    const slow = { query: () => queryAnswered } as unknown as DataSource;

    const cut = request(serverOn(slow)).get('/api/health').timeout(100);
    await expect(cut).rejects.toThrow(/Timeout/);

    const [entry] = await logEntries(1);
    expect(entry).toMatchObject({ route: '/api/health', status: null, aborted: true });
    // The server is still waiting on the fake query: answer it and let the handler finish before the next test.
    answerQuery();
    await queryAnswered;
  });

  it('a failing health check is logged', async () => {
    const unreachable = { query: () => Promise.reject(new Error('connection refused')) } as unknown as DataSource;

    const response = await request(serverOn(unreachable)).get('/api/health');

    const [entry] = await logEntries(1);
    expect(response.status).toBe(503);
    expect(entry).toMatchObject({ route: '/api/health', status: 503 });
  });
});
