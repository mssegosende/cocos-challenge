import { computeCashBalance, computeShareBalance } from '../balance';
import { InvalidOrderError, NotFoundError } from '../errors';
import { STOCK_INSTRUMENT_TYPE, type NewOrder, type OrderRequest, type PlacedOrder } from '../order';
import { findShortfall, priceOrder, statusForAccepted } from '../order-rules';
import type { OrderStore } from '../ports/order-store';

export class PlaceOrder {
  constructor(private readonly orderStore: OrderStore) {}

  async execute(request: OrderRequest): Promise<PlacedOrder> {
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
    const orderBase = {
      userId: request.userId,
      instrumentId: request.instrumentId,
      side: request.side,
      type: request.type,
    };

    if (priced.outcome === 'rejected') {
      // These rejections don't depend on the balance: no lock needed.
      const order = await this.orderStore.save({
        ...orderBase,
        size: priced.size,
        price: priced.price,
        status: 'REJECTED',
        datetime: new Date(),
      });
      return { order, reason: priced.reason };
    }

    // The lock covers only the balance check and the insert, so it's held as briefly as possible.
    return this.orderStore.withUserLock(request.userId, async (locked) => {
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
        datetime: new Date(),
      };
      const order = await locked.save(newOrder);
      return reason === null ? { order } : { order, reason };
    });
  }
}
