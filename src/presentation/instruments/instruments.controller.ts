import type { Request, Response } from 'express';
import type { InstrumentQuote, SearchInstruments } from '../../domain/use-cases/search-instruments';
import { toTwoDecimals } from '../decimal-format';
import { toFieldErrors } from '../field-errors';
import { searchInstrumentsQuerySchema } from './instruments.schema';

export function createInstrumentsController(searchInstruments: SearchInstruments) {
  return {
    search: async (request: Request, response: Response): Promise<void> => {
      const parsed = searchInstrumentsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        response.status(400).json({ error: 'Invalid request', fields: toFieldErrors(parsed.error) });
        return;
      }
      const quotes = await searchInstruments.execute(parsed.data.q ?? '');
      response.status(200).json(quotes.map(toQuoteResponse));
    },
  };
}

function toQuoteResponse(quote: InstrumentQuote) {
  return {
    id: quote.id,
    ticker: quote.ticker,
    name: quote.name,
    lastPrice: toTwoDecimals(quote.lastPrice),
    dailyReturnPct: toTwoDecimals(quote.dailyReturnPct),
  };
}
