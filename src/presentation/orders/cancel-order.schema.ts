import { z } from 'zod';
import { MAX_ORDER_SIZE } from '../../domain/order';

// orders.id and users.id are INT too: a bigger id would reach Postgres and fail there as a 500.
export const cancelOrderParamsSchema = z.strictObject({
  id: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_ORDER_SIZE)
    .meta({ examples: [5] }),
});

export const cancelOrderBodySchema = z
  .strictObject({
    userId: z.number().int().positive().max(MAX_ORDER_SIZE),
  })
  .meta({ examples: [{ userId: 1 }] });
