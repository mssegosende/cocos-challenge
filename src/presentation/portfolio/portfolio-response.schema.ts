import { z } from 'zod';
import { twoDecimalsSchema } from '../response-formats';

export const portfolioResponseSchema = z
  .strictObject({
    totalValue: twoDecimalsSchema,
    availableCash: twoDecimalsSchema,
    positions: z.array(
      z.strictObject({
        instrumentId: z.number().int().positive(),
        ticker: z.string().nullable(),
        name: z.string().nullable(),
        // Negative when the seed sold more than it bought (BMA, user 1).
        quantity: z.number().int(),
        availableQuantity: z.number().int(),
        avgPrice: twoDecimalsSchema.nullable(),
        lastPrice: twoDecimalsSchema.nullable(),
        marketValue: twoDecimalsSchema.nullable(),
        gain: twoDecimalsSchema.nullable(),
        totalReturnPct: twoDecimalsSchema.nullable(),
        dailyReturnPct: twoDecimalsSchema.nullable(),
      }),
    ),
  })
  .meta({
    examples: [
      {
        totalValue: '889756.00',
        availableCash: '627500.00',
        positions: [
          {
            instrumentId: 47,
            ticker: 'PAMP',
            name: 'Pampa Holding S.A.',
            quantity: 40,
            availableQuantity: 40,
            avgPrice: '930.00',
            lastPrice: '925.85',
            marketValue: '37034.00',
            gain: '-166.00',
            totalReturnPct: '-0.45',
            dailyReturnPct: '0.44',
          },
        ],
      },
    ],
  });
