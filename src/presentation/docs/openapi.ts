import { z } from 'zod';
import { healthDownResponseSchema, healthUpResponseSchema } from '../health/health-response.schema';
import { instrumentsResponseSchema } from '../instruments/instruments-response.schema';
import { searchInstrumentsQuerySchema } from '../instruments/instruments.schema';
import { VALID_REQUEST_ID } from '../middlewares/request-logging';
import { cancelOrderBodySchema, cancelOrderParamsSchema } from '../orders/cancel-order.schema';
import { PRINTABLE_ASCII_KEY } from '../orders/idempotency-key';
import { orderResponseSchema } from '../orders/order-response.schema';
import { placeOrderSchema } from '../orders/place-order.schema';
import { portfolioResponseSchema } from '../portfolio/portfolio-response.schema';
import { portfolioParamsSchema } from '../portfolio/portfolio.schema';
import { errorResponseSchema, invalidRequestResponseSchema } from '../response-formats';

type JsonSchema = Record<string, unknown>;
type Location = 'path' | 'query';

// Requests are documented as the client sends them (input): placeOrderSchema then transforms them for the domain.
// OpenAPI 3.1 takes JSON Schema 2020-12 as is, so Zod's output goes in without translation, examples (.meta) included:
// without them Swagger UI makes values up from the ranges and regexes.
function toSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const converted = z.toJSONSchema(schema, { target: 'draft-2020-12', io }) as JsonSchema;
  delete converted.$schema;
  return converted;
}

// One OpenAPI parameter per property of a path or query schema, so the docs list exactly what the schema validates.
function parametersFrom(schema: z.ZodType, location: Location): JsonSchema[] {
  const { properties = {}, required = [] } = toSchema(schema, 'input') as {
    properties?: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(properties).map(([name, propertySchema]) => ({
    name,
    in: location,
    required: location === 'path' || required.includes(name),
    schema: propertySchema,
    // Swagger UI fills a parameter's input from example, not from its schema's examples.
    ...(Array.isArray(propertySchema.examples) ? { example: propertySchema.examples[0] as unknown } : {}),
  }));
}

const reference = (kind: 'schemas' | 'headers' | 'parameters', name: string) => ({
  $ref: `#/components/${kind}/${name}`,
});

function jsonResponse(description: string, schemaName: string, extraHeaders: JsonSchema = {}): JsonSchema {
  return {
    description,
    headers: { 'X-Request-Id': reference('headers', 'XRequestId'), ...extraHeaders },
    content: { 'application/json': { schema: reference('schemas', schemaName) } },
  };
}

const error = (description: string) => jsonResponse(description, 'Error');
const invalidRequest = jsonResponse('Invalid request: what failed, by field. Nothing is stored.', 'InvalidRequest');
const internalError = error('Unexpected error. The response has no stack and no database message.');
const rateLimited = error('More than 20 orders placed or cancelled per minute from this IP.');

export function buildOpenApiDocument(): JsonSchema {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Cocos challenge API',
      version: '1.0.0',
      description: 'Money and percentages travel as strings with 2 decimals.',
    },
    tags: [
      { name: 'Health', description: 'Whether the API and its database are up' },
      { name: 'Instruments', description: 'Stock search, with the latest price' },
      { name: 'Orders', description: 'Placing and cancelling orders' },
      { name: 'Portfolio', description: 'Holdings, cash and returns' },
    ],
    paths: {
      '/api/health': {
        get: {
          tags: ['Health'],
          summary: 'Health, including the database',
          responses: {
            '200': jsonResponse('The API and the database are up.', 'HealthUp'),
            '503': jsonResponse('The database is unreachable.', 'HealthDown'),
          },
        },
      },
      '/api/v1/instruments': {
        get: {
          tags: ['Instruments'],
          summary: 'Search stocks by ticker or name',
          parameters: [...parametersFrom(searchInstrumentsQuerySchema, 'query'), reference('parameters', 'RequestId')],
          responses: {
            '200': jsonResponse(
              'Matching stocks (never ARS), with their latest price and daily return.',
              'Instruments',
            ),
            '400': invalidRequest,
            '500': internalError,
          },
        },
      },
      '/api/v1/orders': {
        post: {
          tags: ['Orders'],
          summary: 'Place a MARKET or LIMIT order',
          parameters: [reference('parameters', 'IdempotencyKey'), reference('parameters', 'RequestId')],
          requestBody: {
            required: true,
            description:
              'Send exactly one of size or amount. price is required for LIMIT and not allowed for MARKET. ' +
              'amount and price must be greater than 0.',
            content: { 'application/json': { schema: reference('schemas', 'PlaceOrderRequest') } },
          },
          responses: {
            '201': jsonResponse(
              'The order as stored: FILLED, NEW or REJECTED. A REJECTED order also carries a reason. ' +
                'A replay returns the original order with Idempotent-Replayed.',
              'Order',
              { 'Idempotent-Replayed': reference('headers', 'IdempotentReplayed') },
            ),
            '400': invalidRequest,
            '404': error('User or instrument not found.'),
            '413': error('Body over 10 kb.'),
            '422': error('The Idempotency-Key was already used with a different request.'),
            '429': rateLimited,
            '501': error('The idempotency_keys table is missing.'),
            '503': jsonResponse("The user's orders are busy: retry after the given seconds.", 'Error', {
              'Retry-After': reference('headers', 'RetryAfter'),
            }),
            '500': internalError,
          },
        },
      },
      '/api/v1/orders/{id}/cancel': {
        post: {
          tags: ['Orders'],
          summary: "Cancel one of the user's NEW orders",
          parameters: [...parametersFrom(cancelOrderParamsSchema, 'path'), reference('parameters', 'RequestId')],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: reference('schemas', 'CancelOrderRequest') } },
          },
          responses: {
            '200': jsonResponse('The order as CANCELLED, also when it already was.', 'Order'),
            '400': invalidRequest,
            '404': error('No such order for this user.'),
            '409': error('The order is FILLED or REJECTED.'),
            '429': rateLimited,
            '500': internalError,
          },
        },
      },
      '/api/v1/portfolio/{userId}': {
        get: {
          tags: ['Portfolio'],
          summary: "A user's portfolio",
          parameters: [...parametersFrom(portfolioParamsSchema, 'path'), reference('parameters', 'RequestId')],
          responses: {
            '200': jsonResponse('Total value, available cash and positions.', 'Portfolio'),
            '400': invalidRequest,
            '404': error('User not found.'),
            '500': internalError,
          },
        },
      },
    },
    components: {
      schemas: {
        PlaceOrderRequest: toSchema(placeOrderSchema, 'input'),
        CancelOrderRequest: toSchema(cancelOrderBodySchema, 'input'),
        Order: toSchema(orderResponseSchema, 'output'),
        Portfolio: toSchema(portfolioResponseSchema, 'output'),
        Instruments: toSchema(instrumentsResponseSchema, 'output'),
        HealthUp: toSchema(healthUpResponseSchema, 'output'),
        HealthDown: toSchema(healthDownResponseSchema, 'output'),
        Error: toSchema(errorResponseSchema, 'output'),
        InvalidRequest: toSchema(invalidRequestResponseSchema, 'output'),
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          description: 'A new key per order. Same key and same request: the original order. With or without quotes.',
          schema: { type: 'string', pattern: PRINTABLE_ASCII_KEY.source },
          example: 'order-pamp-001',
        },
        RequestId: {
          name: 'X-Request-Id',
          in: 'header',
          required: false,
          description: 'Kept if valid, otherwise replaced by a UUID. Logged with the request.',
          schema: { type: 'string', pattern: VALID_REQUEST_ID.source },
          example: 'demo-123',
        },
      },
      headers: {
        XRequestId: { description: 'The id this request was logged with.', schema: { type: 'string' } },
        IdempotentReplayed: {
          description: 'Present on a replay: nothing new was stored.',
          schema: { type: 'string', enum: ['true'] },
        },
        RetryAfter: { description: 'Seconds to wait before retrying.', schema: { type: 'integer' } },
      },
    },
  };
}
