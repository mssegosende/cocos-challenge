import type Decimal from 'decimal.js';
import type { LedgerOrder } from '../balance';
import type { NewOrder, Order, StoredOrder } from '../order';

export interface InstrumentSummary {
  id: number;
  type: string | null;
}

export interface LockedOrders {
  listLedgerOrders(): Promise<LedgerOrder[]>;
  save(order: NewOrder): Promise<Order>;
}

export interface OrderStore {
  userExists(userId: number): Promise<boolean>;
  findInstrument(instrumentId: number): Promise<InstrumentSummary | null>;
  findLatestClose(instrumentId: number): Promise<Decimal | null>;
  save(order: NewOrder): Promise<Order>;
  // Runs `work` in a transaction holding the user's row lock, so concurrent orders from one user can't spend the same cash.
  withUserLock<Result>(userId: number, work: (locked: LockedOrders) => Promise<Result>): Promise<Result>;
  // One conditional UPDATE: of several concurrent calls, only one gets the order back.
  cancelIfNew(orderId: number, userId: number): Promise<StoredOrder | null>;
  findUserOrder(orderId: number, userId: number): Promise<StoredOrder | null>;
}
