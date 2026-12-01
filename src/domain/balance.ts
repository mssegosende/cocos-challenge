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

export interface FilledPosition {
  quantity: number;
  // Kept even after the position is sold to 0: the average price weighs every FILLED buy.
  boughtShares: number;
  boughtValue: Decimal;
}

// What a set of FILLED orders adds up to. A FILLED order never changes, so this total can be stored and reused
// (the balance snapshot); NEW orders can still be cancelled, so they are never part of it.
export interface FilledTotals {
  cash: Decimal;
  positions: Map<number, FilledPosition>;
}

// No order in `orders` may also be in `opening`: it would be counted twice.
export interface Ledger {
  opening: FilledTotals;
  orders: LedgerOrder[];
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

export function emptyFilledTotals(): FilledTotals {
  return { cash: new Decimal(0), positions: new Map() };
}

export function fullLedger(orders: LedgerOrder[]): Ledger {
  return { opening: emptyFilledTotals(), orders };
}

// Each order counts at its own price, not at today's close.
// No clamping: an inconsistent seed position stays negative (BMA −10).
export function foldFilled(opening: FilledTotals, orders: LedgerOrder[]): FilledTotals {
  let cash = opening.cash;
  const positions = new Map(opening.positions);

  for (const order of orders) {
    if (order.status !== 'FILLED') {
      continue;
    }
    const value = order.price.times(order.size);
    cash = order.side === 'CASH_IN' || order.side === 'SELL' ? cash.plus(value) : cash.minus(value);
    if (order.side === 'BUY' || order.side === 'SELL') {
      const position = positions.get(order.instrumentId) ?? {
        quantity: 0,
        boughtShares: 0,
        boughtValue: new Decimal(0),
      };
      positions.set(
        order.instrumentId,
        order.side === 'BUY'
          ? {
              quantity: position.quantity + order.size,
              boughtShares: position.boughtShares + order.size,
              boughtValue: position.boughtValue.plus(value),
            }
          : { ...position, quantity: position.quantity - order.size },
      );
    }
  }

  return { cash, positions };
}

export function computeCashBalance(ledger: Ledger): CashBalance {
  const { cash } = foldFilled(ledger.opening, ledger.orders);
  let reservedCash = new Decimal(0);
  for (const order of ledger.orders) {
    if (order.status === 'NEW' && order.side === 'BUY') {
      reservedCash = reservedCash.plus(order.price.times(order.size));
    }
  }
  return { cash, reservedCash, availableCash: cash.minus(reservedCash) };
}

export function shareBalanceOf(filled: FilledTotals, orders: LedgerOrder[], instrumentId: number): ShareBalance {
  const quantity = filled.positions.get(instrumentId)?.quantity ?? 0;
  let reservedQuantity = 0;
  for (const order of orders) {
    if (order.instrumentId === instrumentId && order.status === 'NEW' && order.side === 'SELL') {
      reservedQuantity += order.size;
    }
  }
  return { quantity, reservedQuantity, availableQuantity: quantity - reservedQuantity };
}

export function computeShareBalance(ledger: Ledger, instrumentId: number): ShareBalance {
  return shareBalanceOf(foldFilled(ledger.opening, ledger.orders), ledger.orders, instrumentId);
}
