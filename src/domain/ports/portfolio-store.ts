import type { LedgerOrder } from '../balance';
import type { InstrumentInfo, LatestPrice } from '../portfolio';

export interface PortfolioStore {
  userExists(userId: number): Promise<boolean>;
  listLedgerOrders(userId: number): Promise<LedgerOrder[]>;
  findInstruments(instrumentIds: number[]): Promise<InstrumentInfo[]>;
  findLatestPrices(instrumentIds: number[]): Promise<LatestPrice[]>;
}
