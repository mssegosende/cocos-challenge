import { computeCashBalance, computeShareBalance } from '../balance';
import { IdempotencyKeyRaceError, IdempotencyKeyReusedError, InvalidOrderError, NotFoundError } from '../errors';
import { expiredBefore, fingerprintOrderRequest, isExpired } from '../idempotency';
import {
  STOCK_INSTRUMENT_TYPE,
  type NewOrder,
  type Order,
  type OrderRequest,
  type PlacedOrder,
  type RejectionReason,
  type StoredOrder,
} from '../order';
import { findShortfall, priceOrder, statusForAccepted, type PricedOrder } from '../order-rules';
import type { IdempotencyEntry, LockedOrders, OrderStore } from '../ports/order-store';

interface NewlyPlaced {
  order: Order;
  reason?: RejectionReason;
}

export class PlaceOrder {
  constructor(private readonly orderStore: OrderStore) {}

  async execute(request: OrderRequest, idempotencyKey: string): Promise<PlacedOrder> {
    // What fails here creates nothing, so it stores no key either.
    const [userExists, instrument] = await Promise.all([
      this.orderStore.userExists(request.userId),
      this.orderStore.findInstrument(request.instrumentId),
    ]);
    if (!userExists) {
      throw new NotFoundError('User');
    }
    if (instrument === null) {
      throw new NotFoundError('Instrument');
    }
    if (instrument.type !== STOCK_INSTRUMENT_TYPE) {
      throw new InvalidOrderError('instrumentId', 'BUY and SELL orders only apply to stocks (ACCIONES)');
    }

    const latestClose = request.type === 'MARKET' ? await this.orderStore.findLatestClose(request.instrumentId) : null;
    const priced = priceOrder(request, latestClose);
    const requestHash = fingerprintOrderRequest(request);

    try {
      // Every stored order, REJECTED included, goes through the lock and the key.
      return await this.orderStore.withUserLock(request.userId, async (locked) => {
        const now = new Date();
        const previous = await locked.findIdempotencyEntry(idempotencyKey);
        if (previous !== null && !isExpired(previous.createdAt, now)) {
          return replay(previous, requestHash, (orderId) => locked.findOrder(orderId));
        }

        const placed = await placeLocked(locked, request, priced, now);
        const entry: IdempotencyEntry = {
          requestHash,
          orderId: placed.order.id,
          orderStatus: placed.order.status,
          reason: placed.reason ?? null,
          createdAt: now,
        };
        if (previous === null) {
          await locked.insertIdempotencyEntry(idempotencyKey, entry);
        } else {
          await locked.replaceExpiredIdempotencyEntry(idempotencyKey, entry, expiredBefore(now));
        }
        return { ...placed, replayed: false };
      });
    } catch (error) {
      if (!(error instanceof IdempotencyKeyRaceError)) {
        throw error;
      }
      // The transaction rolled back, losing order included: answer with what the winner stored.
      const winner = await this.orderStore.findIdempotencyEntry(request.userId, idempotencyKey);
      if (winner === null) {
        throw error;
      }
      return replay(winner, requestHash, (orderId) => this.orderStore.findUserOrder(orderId, request.userId));
    }
  }
}

async function placeLocked(
  locked: LockedOrders,
  request: OrderRequest,
  priced: PricedOrder,
  now: Date,
): Promise<NewlyPlaced> {
  const orderBase = {
    userId: request.userId,
    instrumentId: request.instrumentId,
    side: request.side,
    type: request.type,
  };

  if (priced.outcome === 'rejected') {
    const order = await locked.save({
      ...orderBase,
      size: priced.size,
      price: priced.price,
      status: 'REJECTED',
      datetime: now,
    });
    return { order, reason: priced.reason };
  }

  const ledgerOrders = await locked.listLedgerOrders();
  const reason = findShortfall(
    request.side,
    priced.size,
    priced.price,
    computeCashBalance(ledgerOrders),
    computeShareBalance(ledgerOrders, request.instrumentId),
  );
  const newOrder: NewOrder = {
    ...orderBase,
    size: priced.size,
    price: priced.price,
    status: reason === null ? statusForAccepted(request.type) : 'REJECTED',
    datetime: now,
  };
  const order = await locked.save(newOrder);
  return reason === null ? { order } : { order, reason };
}

async function replay(
  entry: IdempotencyEntry,
  requestHash: string,
  findOrder: (orderId: number) => Promise<StoredOrder | null>,
): Promise<PlacedOrder> {
  if (entry.requestHash !== requestHash) {
    throw new IdempotencyKeyReusedError();
  }
  const order = await findOrder(entry.orderId);
  if (order === null) {
    throw new Error(`Order ${entry.orderId} of an idempotency key is missing`);
  }
  const placed: PlacedOrder = { order: { ...order, status: entry.orderStatus }, replayed: true };
  return entry.reason === null ? placed : { ...placed, reason: entry.reason as RejectionReason };
}
