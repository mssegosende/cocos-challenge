import { z } from 'zod';

// What toTwoDecimals produces: money and percentages as strings with 2 decimals, negative when they are.
export const twoDecimalsSchema = z.string().regex(/^-?\d+\.\d{2}$/);

export const errorResponseSchema = z
  .strictObject({ error: z.string() })
  .meta({ examples: [{ error: 'Only NEW orders can be cancelled' }] });

export const invalidRequestResponseSchema = z
  .strictObject({
    error: z.literal('Invalid request'),
    fields: z.array(z.strictObject({ field: z.string(), message: z.string() })),
  })
  .meta({
    examples: [{ error: 'Invalid request', fields: [{ field: 'Idempotency-Key', message: 'Required header' }] }],
  });
