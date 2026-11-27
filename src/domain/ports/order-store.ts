import type Decimal from 'decimal.js';
import type { LedgerOrder } from '../balance';
import type { NewOrder, Order, StoredOrder } from '../order';

export interface InstrumentSummary {
  id: number;
  type: string | null;
}

export interface IdempotencyEntry {
  requestHash: string;
  orderId: number;
  // As they were when the order was placed, so a replay returns the same body.
  orderStatus: string;
  reason: string | null;
  createdAt: Date;
}

export interface LockedOrders {
  listLedgerOrders(): Promise<LedgerOrder[]>;
  save(order: NewOrder): Promise<Order>;
  findIdempotencyEntry(key: string): Promise<IdempotencyEntry | null>;
  findOrder(orderId: number): Promise<StoredOrder | null>;
  insertIdempotencyEntry(key: string, entry: IdempotencyEntry): Promise<void>;
  replaceExpiredIdempotencyEntry(key: string, entry: IdempotencyEntry, expiredBefore: Date): Promise<void>;
}

export interface OrderStore {
  userExists(userId: number): Promise<boolean>;
  findInstrument(instrumentId: number): Promise<InstrumentSummary | null>;
  findLatestClose(instrumentId: number): Promise<Decimal | null>;
  // Runs `work` in a transaction holding the user's row lock, so concurrent orders from one user can't spend the same cash.
  withUserLock<Result>(userId: number, work: (locked: LockedOrders) => Promise<Result>): Promise<Result>;
  findIdempotencyEntry(userId: number, key: string): Promise<IdempotencyEntry | null>;
  // One conditional UPDATE: of several concurrent calls, only one gets the order back.
  cancelIfNew(orderId: number, userId: number): Promise<StoredOrder | null>;
  findUserOrder(orderId: number, userId: number): Promise<StoredOrder | null>;
}
