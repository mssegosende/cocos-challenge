import type Decimal from 'decimal.js';
import type { CashBalance, ShareBalance } from './balance';
import { InvalidOrderError } from './errors';
import {
  MAX_ORDER_SIZE,
  type OrderRequest,
  type OrderStatus,
  type OrderType,
  type RejectionReason,
  type TradeSide,
} from './order';

export type PricedOrder =
  | { outcome: 'priced'; size: number; price: Decimal }
  | { outcome: 'rejected'; size: number | null; price: Decimal | null; reason: 'NO_MARKET_PRICE' | 'ZERO_SHARES' };

// Rounds down, so an order never spends more than the amount sent.
export function sharesFromAmount(amount: Decimal, price: Decimal): number {
  return amount.dividedToIntegerBy(price).toNumber();
}

export function priceOrder(request: OrderRequest, latestClose: Decimal | null): PricedOrder {
  const price = request.type === 'MARKET' ? latestClose : request.price;

  if (price === null) {
    return { outcome: 'rejected', size: request.size ?? null, price: null, reason: 'NO_MARKET_PRICE' };
  }

  const size = request.amount === undefined ? request.size : sharesFromAmount(request.amount, price);
  // orders.size is INT: a bigger size can't be stored, so it's a 400, not a REJECTED.
  if (size > MAX_ORDER_SIZE) {
    throw new InvalidOrderError('amount', `Buys more than ${MAX_ORDER_SIZE} shares, the most an order can hold`);
  }
  if (size === 0) {
    return { outcome: 'rejected', size: 0, price, reason: 'ZERO_SHARES' };
  }

  return { outcome: 'priced', size, price };
}

// Against the available balance, not the cash: what NEW orders reserve can't be spent or sold twice.
export function findShortfall(
  side: TradeSide,
  size: number,
  price: Decimal,
  cashBalance: CashBalance,
  shareBalance: ShareBalance,
): RejectionReason | null {
  if (side === 'BUY') {
    return price.times(size).greaterThan(cashBalance.availableCash) ? 'INSUFFICIENT_CASH' : null;
  }
  return size > shareBalance.availableQuantity ? 'INSUFFICIENT_SHARES' : null;
}

export function statusForAccepted(type: OrderType): OrderStatus {
  return type === 'MARKET' ? 'FILLED' : 'NEW';
}
