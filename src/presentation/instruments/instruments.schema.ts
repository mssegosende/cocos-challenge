import { z } from 'zod';

// A repeated ?q= arrives as an array and fails as a 400. No search needs more than 50 characters.
export const searchInstrumentsQuerySchema = z.strictObject({
  q: z
    .string()
    .trim()
    .max(50)
    .meta({ examples: ['pamp'] })
    .optional(),
});
