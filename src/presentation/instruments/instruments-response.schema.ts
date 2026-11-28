import { z } from 'zod';
import { twoDecimalsSchema } from '../response-formats';

export const instrumentsResponseSchema = z
  .array(
    z.strictObject({
      id: z.number().int().positive(),
      ticker: z.string().nullable(),
      name: z.string().nullable(),
      lastPrice: twoDecimalsSchema.nullable(),
      dailyReturnPct: twoDecimalsSchema.nullable(),
    }),
  )
  .meta({
    examples: [
      [
        { id: 47, ticker: 'PAMP', name: 'Pampa Holding S.A.', lastPrice: '925.85', dailyReturnPct: '0.44' },
        { id: 3, ticker: 'PGR', name: 'Phoenix Global Resources', lastPrice: null, dailyReturnPct: null },
      ],
    ],
  });
