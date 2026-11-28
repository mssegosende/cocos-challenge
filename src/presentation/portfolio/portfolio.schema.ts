import { z } from 'zod';
import { MAX_ORDER_SIZE } from '../../domain/order';

// users.id is INT too: a bigger id would reach Postgres and fail there as a 500.
export const portfolioParamsSchema = z.strictObject({
  userId: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_ORDER_SIZE)
    .meta({ examples: [1] }),
});
