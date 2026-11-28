import { z } from 'zod';

// One schema per status: with a union, Swagger UI shows the first member as the example for both.
export const healthUpResponseSchema = z
  .strictObject({ status: z.literal('ok'), db: z.literal('up') })
  .meta({ examples: [{ status: 'ok', db: 'up' }] });

export const healthDownResponseSchema = z
  .strictObject({ status: z.literal('error'), db: z.literal('down') })
  .meta({ examples: [{ status: 'error', db: 'down' }] });
