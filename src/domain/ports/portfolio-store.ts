import type { Ledger } from '../balance';
import type { InstrumentInfo, LatestPrice } from '../portfolio';

export interface PortfolioStore {
  userExists(userId: number): Promise<boolean>;
  loadLedger(userId: number): Promise<Ledger>;
  findInstruments(instrumentIds: number[]): Promise<InstrumentInfo[]>;
  findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]>;
}
