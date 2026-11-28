import type { Express } from 'express';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { dataSource } from '../../src/data/data-source';
import { buildOpenApiDocument } from '../../src/presentation/docs/openapi';
import type { z } from 'zod';
import { healthDownResponseSchema, healthUpResponseSchema } from '../../src/presentation/health/health-response.schema';
import { instrumentsResponseSchema } from '../../src/presentation/instruments/instruments-response.schema';
import { searchInstrumentsQuerySchema } from '../../src/presentation/instruments/instruments.schema';
import { cancelOrderBodySchema, cancelOrderParamsSchema } from '../../src/presentation/orders/cancel-order.schema';
import { orderResponseSchema } from '../../src/presentation/orders/order-response.schema';
import { placeOrderSchema } from '../../src/presentation/orders/place-order.schema';
import { portfolioResponseSchema } from '../../src/presentation/portfolio/portfolio-response.schema';
import { portfolioParamsSchema } from '../../src/presentation/portfolio/portfolio.schema';
import { errorResponseSchema, invalidRequestResponseSchema } from '../../src/presentation/response-formats';
import { createServer } from '../../src/presentation/server';

interface RouterLayer {
  rawPath?: string;
  handle?: { stack?: { route?: { path: string; methods: Record<string, boolean> } }[] };
}

interface Operation {
  parameters?: { name?: string; in?: string; required?: boolean; $ref?: string }[];
  responses: Record<string, { headers?: Record<string, unknown> }>;
}

type Paths = Record<string, Record<string, Operation>>;

// The docs themselves are routes too, but they aren't part of the API they describe.
const DOCS_ROUTES = ['GET /api/docs', 'GET /api/docs/openapi.json'];

const document = buildOpenApiDocument() as { paths: Paths };

// rawPath and handle.stack aren't public API of Express's router: if an upgrade changes them, the list comes out empty
// and the test below fails instead of passing without checking anything.
function listRoutes(app: Express): string[] {
  const layers = (app.router as unknown as { stack: RouterLayer[] }).stack;
  return layers.flatMap((layer) =>
    (layer.handle?.stack ?? []).flatMap((inner) => {
      if (inner.route === undefined || layer.rawPath === undefined) {
        return [];
      }
      const path = inner.route.path === '/' ? layer.rawPath : `${layer.rawPath}${inner.route.path}`;
      return Object.keys(inner.route.methods).map((method) => `${method.toUpperCase()} ${path}`);
    }),
  );
}

function listOperations(): string[] {
  return Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`),
  );
}

function operation(method: string, path: string): Operation {
  return document.paths[path][method];
}

let server: Express;

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.destroy();
});

beforeEach(() => {
  server = createServer(dataSource, { idempotencyTableExists: true });
});

describe('OpenAPI spec · routes and operations match', () => {
  it('every route has an operation, and every operation a route', () => {
    const routes = listRoutes(server).filter((route) => !DOCS_ROUTES.includes(route));

    expect(routes).not.toHaveLength(0);
    expect([...routes].sort()).toEqual([...listOperations()].sort());
  });

  it.each([
    ['post', '/api/v1/orders', ['201', '400', '404', '413', '422', '429', '501', '503', '500']],
    ['post', '/api/v1/orders/{id}/cancel', ['200', '400', '404', '409', '429', '500']],
    ['get', '/api/v1/portfolio/{userId}', ['200', '400', '404', '500']],
    ['get', '/api/v1/instruments', ['200', '400', '500']],
    ['get', '/api/health', ['200', '503']],
  ])('%s %s documents the statuses it can answer', (method, path, statuses) => {
    expect(Object.keys(operation(method, path).responses).sort()).toEqual([...statuses].sort());
  });

  it('every response documents X-Request-Id', () => {
    const responses = Object.values(document.paths).flatMap((methods) =>
      Object.values(methods).flatMap((entry) => Object.values(entry.responses)),
    );

    expect(responses.every((response) => response.headers?.['X-Request-Id'] !== undefined)).toBe(true);
  });

  it('placing an order requires Idempotency-Key; its 201 has Idempotent-Replayed and its 503 Retry-After', () => {
    const placeOrder = operation('post', '/api/v1/orders');

    expect(placeOrder.parameters).toContainEqual({ $ref: '#/components/parameters/IdempotencyKey' });
    expect(placeOrder.responses['201'].headers).toHaveProperty('Idempotent-Replayed');
    expect(placeOrder.responses['503'].headers).toHaveProperty('Retry-After');
  });
});

describe('OpenAPI spec · examples', () => {
  const spec = buildOpenApiDocument() as {
    components: { schemas: Record<string, { examples?: unknown[] }> };
    paths: Paths;
  };
  const componentSchemas: [string, z.ZodType][] = [
    ['PlaceOrderRequest', placeOrderSchema],
    ['CancelOrderRequest', cancelOrderBodySchema],
    ['Order', orderResponseSchema],
    ['Portfolio', portfolioResponseSchema],
    ['Instruments', instrumentsResponseSchema],
    ['HealthUp', healthUpResponseSchema],
    ['HealthDown', healthDownResponseSchema],
    ['Error', errorResponseSchema],
    ['InvalidRequest', invalidRequestResponseSchema],
  ];

  it('every component schema is checked here', () => {
    expect(componentSchemas.map(([name]) => name).sort()).toEqual(Object.keys(spec.components.schemas).sort());
  });

  // Through the real schema, transform included: an example the API would reject can't be in the docs.
  it.each(componentSchemas)('%s has examples, and each one passes its own schema', (name, schema) => {
    const examples = spec.components.schemas[name].examples ?? [];

    expect(examples).not.toHaveLength(0);
    for (const example of examples) {
      expect(schema.safeParse(example).success).toBe(true);
    }
  });

  it.each([
    ['post', '/api/v1/orders/{id}/cancel', 'id', cancelOrderParamsSchema],
    ['get', '/api/v1/portfolio/{userId}', 'userId', portfolioParamsSchema],
    ['get', '/api/v1/instruments', 'q', searchInstrumentsQuerySchema],
  ])('%s %s: the %s parameter example passes its schema', (method, path, name, schema) => {
    const parameter = operation(method, path).parameters?.find((entry) => entry.name === name) as { example?: unknown };

    expect(parameter.example).toBeDefined();
    expect(schema.safeParse({ [name]: String(parameter.example) }).success).toBe(true);
  });
});

describe('Swagger UI at /api/docs', () => {
  it('serves the UI with scripts from its own origin only, none inline', async () => {
    const response = await request(server).get('/api/docs/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    const scripts = [...response.text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).not.toHaveLength(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/src="\.\/[\w.-]+\.js"/);
      expect(body.trim()).toBe('');
    }
    for (const [, attributes] of scripts) {
      const source = /src="\.\/([\w.-]+\.js)"/.exec(attributes)?.[1];
      expect((await request(server).get(`/api/docs/${source}`)).status).toBe(200);
    }
  });

  it('drops upgrade-insecure-requests only under /api/docs', async () => {
    const docs = await request(server).get('/api/docs/');
    const api = await request(server).get('/api/v1/instruments?q=pamp');

    expect(docs.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(docs.headers['content-security-policy']).toContain("script-src 'self'");
    expect(api.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  });

  it('serves the raw spec as OpenAPI 3.1', async () => {
    const response = await request(server).get('/api/docs/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ openapi: '3.1.0' });
    expect(Object.keys(response.body.paths).sort()).toEqual(Object.keys(document.paths).sort());
  });
});

describe('health responses match their schema', () => {
  it('200 when the database is up', async () => {
    const response = await request(server).get('/api/health');

    expect(response.status).toBe(200);
    expect(healthUpResponseSchema.parse(response.body)).toEqual({ status: 'ok', db: 'up' });
  });

  it('503 when the database is down', async () => {
    const unreachable = { query: () => Promise.reject(new Error('connection refused')) } as unknown as DataSource;

    const response = await request(createServer(unreachable, { idempotencyTableExists: true })).get('/api/health');

    expect(response.status).toBe(503);
    expect(healthDownResponseSchema.parse(response.body)).toEqual({ status: 'error', db: 'down' });
  });
});
