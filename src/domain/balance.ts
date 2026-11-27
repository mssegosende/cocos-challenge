import Decimal from 'decimal.js';
import type { OrderSide, OrderStatus } from './order';

// No balances table: every balance is computed from orders.
export interface LedgerOrder {
  instrumentId: number;
  side: OrderSide;
  size: number;
  price: Decimal;
  status: OrderStatus;
}

export interface CashBalance {
  cash: Decimal;
  reservedCash: Decimal;
  availableCash: Decimal;
}

export interface ShareBalance {
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
}

// Each order counts at its own price, not at today's close.
export function computeCashBalance(orders: LedgerOrder[]): CashBalance {
  let cash = new Decimal(0);
  let reservedCash = new Decimal(0);

  for (const order of orders) {
    const value = order.price.times(order.size);
    if (order.status === 'FILLED') {
      cash = order.side === 'CASH_IN' || order.side === 'SELL' ? cash.plus(value) : cash.minus(value);
    } else if (order.status === 'NEW' && order.side === 'BUY') {
      reservedCash = reservedCash.plus(value);
    }
  }

  return { cash, reservedCash, availableCash: cash.minus(reservedCash) };
}

// No clamping: an inconsistent seed position stays negative (BMA −10).
export function computeShareBalance(orders: LedgerOrder[], instrumentId: number): ShareBalance {
  let quantity = 0;
  let reservedQuantity = 0;

  for (const order of orders) {
    if (order.instrumentId !== instrumentId) {
      continue;
    }
    if (order.status === 'FILLED' && order.side === 'BUY') {
      quantity += order.size;
    } else if (order.status === 'FILLED' && order.side === 'SELL') {
      quantity -= order.size;
    } else if (order.status === 'NEW' && order.side === 'SELL') {
      reservedQuantity += order.size;
    }
  }

  return { quantity, reservedQuantity, availableQuantity: quantity - reservedQuantity };
}
