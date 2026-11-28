import { z } from 'zod';
import { twoDecimalsSchema } from '../response-formats';

// The row as stored: every column is nullable in the provided schema.
export const orderResponseSchema = z
  .strictObject({
    id: z.number().int().positive(),
    instrumentId: z.number().int().positive().nullable(),
    side: z.enum(['BUY', 'SELL', 'CASH_IN', 'CASH_OUT']).nullable(),
    type: z.enum(['MARKET', 'LIMIT']).nullable(),
    // 0 is a real value: a REJECTED order whose amount doesn't reach one share.
    size: z.number().int().nonnegative().nullable(),
    price: twoDecimalsSchema.nullable(),
    status: z.enum(['NEW', 'FILLED', 'REJECTED', 'CANCELLED']).nullable(),
    datetime: z.iso.datetime().nullable(),
    reason: z.enum(['INSUFFICIENT_CASH', 'INSUFFICIENT_SHARES', 'NO_MARKET_PRICE', 'ZERO_SHARES']).optional(),
  })
  .meta({
    examples: [
      {
        id: 12,
        instrumentId: 47,
        side: 'BUY',
        type: 'MARKET',
        size: 10,
        price: '925.85',
        status: 'FILLED',
        datetime: '2026-11-28T14:05:12.345Z',
      },
      {
        id: 13,
        instrumentId: 3,
        side: 'BUY',
        type: 'MARKET',
        size: null,
        price: null,
        status: 'REJECTED',
        datetime: '2026-11-28T14:06:40.120Z',
        reason: 'NO_MARKET_PRICE',
      },
    ],
  });
