import type Decimal from 'decimal.js';
import type { InstrumentStore } from '../ports/instrument-store';
import { percentChange } from '../returns';

export interface InstrumentQuote {
  id: number;
  ticker: string | null;
  name: string | null;
  lastPrice: Decimal | null;
  dailyReturnPct: Decimal | null;
}

export class SearchInstruments {
  constructor(private readonly instrumentStore: InstrumentStore) {}

  async execute(query: string): Promise<InstrumentQuote[]> {
    const instruments = await this.instrumentStore.searchStocks(query);
    const latestPrices = await this.instrumentStore.findLatestPrices(instruments.map((instrument) => instrument.id));
    const pricesById = new Map(latestPrices.map((latestPrice) => [latestPrice.instrumentId, latestPrice]));

    return instruments.map((instrument) => {
      const latestPrice = pricesById.get(instrument.id);
      const lastPrice = latestPrice?.close ?? null;
      return {
        id: instrument.id,
        ticker: instrument.ticker,
        name: instrument.name,
        lastPrice,
        dailyReturnPct: percentChange(lastPrice, latestPrice?.previousClose ?? null),
      };
    });
  }
}
