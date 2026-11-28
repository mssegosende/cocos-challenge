import Decimal from 'decimal.js';
import { z } from 'zod';
import { MAX_ORDER_SIZE, type OrderRequest } from '../../domain/order';

const positiveInt = z.number().int().positive().max(MAX_ORDER_SIZE);
// Money travels as a string so it never becomes a float; 8 digits and 2 decimals is NUMERIC(10,2).
const money = z
  .string()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Expected a string with up to 8 digits and 2 decimals')
  .refine((value) => new Decimal(value).greaterThan(0), 'Must be greater than 0');

export const placeOrderSchema = z
  .strictObject({
    userId: positiveInt,
    instrumentId: positiveInt,
    side: z.enum(['BUY', 'SELL']),
    type: z.enum(['MARKET', 'LIMIT']),
    size: positiveInt.optional(),
    amount: money.optional(),
    price: money.optional(),
  })
  .meta({
    examples: [
      { userId: 1, instrumentId: 47, side: 'BUY', type: 'MARKET', size: 10 },
      { userId: 1, instrumentId: 47, side: 'BUY', type: 'LIMIT', amount: '1000.00', price: '900.00' },
    ],
  })
  .transform((body, context): OrderRequest => {
    const base = { userId: body.userId, instrumentId: body.instrumentId, side: body.side };

    let quantity: { size: number } | { amount: Decimal } | null = null;
    if (body.size !== undefined && body.amount === undefined) {
      quantity = { size: body.size };
    } else if (body.amount !== undefined && body.size === undefined) {
      quantity = { amount: new Decimal(body.amount) };
    } else {
      context.addIssue({ code: 'custom', path: ['size'], message: 'Send exactly one of size or amount' });
    }

    let pricing: { type: 'MARKET' } | { type: 'LIMIT'; price: Decimal } | null = null;
    if (body.type === 'LIMIT' && body.price !== undefined) {
      pricing = { type: 'LIMIT', price: new Decimal(body.price) };
    } else if (body.type === 'MARKET' && body.price === undefined) {
      pricing = { type: 'MARKET' };
    } else {
      const message = body.type === 'LIMIT' ? 'Required for LIMIT orders' : 'Not allowed for MARKET orders';
      context.addIssue({ code: 'custom', path: ['price'], message });
    }

    if (quantity === null || pricing === null) {
      return z.NEVER;
    }
    return { ...base, ...quantity, ...pricing };
  });
