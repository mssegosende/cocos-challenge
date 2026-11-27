import { NotFoundError, OrderNotCancellableError } from '../errors';
import type { StoredOrder } from '../order';
import type { OrderStore } from '../ports/order-store';

export interface CancelRequest {
  orderId: number;
  userId: number;
}

export class CancelOrder {
  constructor(private readonly orderStore: OrderStore) {}

  async execute({ orderId, userId }: CancelRequest): Promise<StoredOrder> {
    const cancelled = await this.orderStore.cancelIfNew(orderId, userId);
    if (cancelled !== null) {
      return cancelled;
    }

    // Another user's order is a 404 too, so ids can't be probed.
    const order = await this.orderStore.findUserOrder(orderId, userId);
    if (order === null) {
      throw new NotFoundError('Order');
    }
    // Already CANCELLED is a success: a retry after a lost response must not look like an error.
    if (order.status === 'CANCELLED') {
      return order;
    }
    throw new OrderNotCancellableError();
  }
}
