import type { InstrumentInfo, LatestPrice } from '../portfolio';

export interface InstrumentStore {
  // An empty query returns every stock.
  searchStocks(query: string): Promise<InstrumentInfo[]>;
  findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]>;
}
