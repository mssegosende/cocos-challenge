import type Decimal from 'decimal.js';

export type OrderSide = 'BUY' | 'SELL' | 'CASH_IN' | 'CASH_OUT';
// The API accepts only BUY and SELL for now; CASH_IN and CASH_OUT come later.
export type TradeSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT';
export type OrderStatus = 'NEW' | 'FILLED' | 'REJECTED' | 'CANCELLED';
export type RejectionReason = 'INSUFFICIENT_CASH' | 'INSUFFICIENT_SHARES' | 'NO_MARKET_PRICE' | 'ZERO_SHARES';

export const STOCK_INSTRUMENT_TYPE = 'ACCIONES';
// orders.size is INT: no order can hold more shares than this.
export const MAX_ORDER_SIZE = 2_147_483_647;

type Quantity = { size: number; amount?: undefined } | { size?: undefined; amount: Decimal };
type Pricing = { type: 'MARKET'; price?: undefined } | { type: 'LIMIT'; price: Decimal };

export type OrderRequest = {
  userId: number;
  instrumentId: number;
  side: TradeSide;
} & Quantity &
  Pricing;

export interface NewOrder {
  userId: number;
  instrumentId: number;
  side: TradeSide;
  type: OrderType;
  // null only for a REJECTED order where it can't be known (no market price).
  size: number | null;
  price: Decimal | null;
  status: OrderStatus;
  datetime: Date;
}

export interface Order extends NewOrder {
  id: number;
}

// An order read back from the table: no column is NOT NULL and none has a CHECK, so nothing is guaranteed.
export interface StoredOrder {
  id: number;
  instrumentId: number | null;
  side: string | null;
  type: string | null;
  size: number | null;
  price: Decimal | null;
  status: string | null;
  datetime: Date | null;
}

export interface PlacedOrder {
  order: StoredOrder;
  // Not in orders: only idempotency_keys keeps it, for replays.
  reason?: RejectionReason;
  // True when the same Idempotency-Key and request came before: nothing new was stored.
  replayed: boolean;
}
