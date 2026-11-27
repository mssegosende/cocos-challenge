import Decimal from 'decimal.js';
import { computeCashBalance, computeShareBalance, type LedgerOrder } from './balance';

export interface InstrumentInfo {
  id: number;
  ticker: string | null;
  name: string | null;
}

export interface LatestPrice {
  instrumentId: number;
  close: Decimal | null;
  previousClose: Decimal | null;
}

export interface Position {
  instrumentId: number;
  ticker: string | null;
  name: string | null;
  quantity: number;
  availableQuantity: number;
  avgPrice: Decimal | null;
  lastPrice: Decimal | null;
  marketValue: Decimal | null;
  gain: Decimal | null;
  totalReturnPct: Decimal | null;
  dailyReturnPct: Decimal | null;
}

export interface Portfolio {
  totalValue: Decimal;
  availableCash: Decimal;
  positions: Position[];
}

const ONE_HUNDRED = new Decimal(100);

// Instruments the user has traded; ARS only moves through CASH_IN/CASH_OUT, so it never shows up.
export function tradedInstrumentIds(orders: LedgerOrder[]): number[] {
  const tradedIds = orders
    .filter((order) => order.status === 'FILLED' && (order.side === 'BUY' || order.side === 'SELL'))
    .map((order) => order.instrumentId);
  return [...new Set(tradedIds)];
}

// Sells don't change it: they realize part of the position at the price it was bought.
export function averageBuyPrice(orders: LedgerOrder[], instrumentId: number): Decimal | null {
  let boughtShares = 0;
  let boughtValue = new Decimal(0);
  for (const order of orders) {
    if (order.instrumentId === instrumentId && order.status === 'FILLED' && order.side === 'BUY') {
      boughtShares += order.size;
      boughtValue = boughtValue.plus(order.price.times(order.size));
    }
  }
  return boughtShares === 0 ? null : boughtValue.dividedBy(boughtShares);
}

function percentChange(current: Decimal | null, reference: Decimal | null): Decimal | null {
  if (current === null || reference === null || reference.isZero()) {
    return null;
  }
  return current.dividedBy(reference).minus(1).times(ONE_HUNDRED);
}

function buildPosition(
  orders: LedgerOrder[],
  instrumentId: number,
  instrument: InstrumentInfo | undefined,
  latestPrice: LatestPrice | undefined,
): Position {
  const { quantity, availableQuantity } = computeShareBalance(orders, instrumentId);
  const avgPrice = averageBuyPrice(orders, instrumentId);
  const lastPrice = latestPrice?.close ?? null;
  // A negative quantity (BMA −10 in the seed) has no meaningful return: null, never 0.
  const returns =
    quantity > 0 && avgPrice !== null && lastPrice !== null
      ? { gain: lastPrice.minus(avgPrice).times(quantity), totalReturnPct: percentChange(lastPrice, avgPrice) }
      : { gain: null, totalReturnPct: null };

  return {
    instrumentId,
    ticker: instrument?.ticker ?? null,
    name: instrument?.name ?? null,
    quantity,
    availableQuantity,
    avgPrice,
    lastPrice,
    // Without a price we don't invent a value: null, and it doesn't add to the total.
    marketValue: lastPrice === null ? null : lastPrice.times(quantity),
    ...returns,
    dailyReturnPct: percentChange(lastPrice, latestPrice?.previousClose ?? null),
  };
}

export function buildPortfolio(orders: LedgerOrder[], instruments: InstrumentInfo[], latestPrices: LatestPrice[]): Portfolio {
  const { cash, availableCash } = computeCashBalance(orders);
  const instrumentsById = new Map(instruments.map((instrument) => [instrument.id, instrument]));
  const pricesById = new Map(latestPrices.map((latestPrice) => [latestPrice.instrumentId, latestPrice]));

  const positions = tradedInstrumentIds(orders)
    .map((instrumentId) => buildPosition(orders, instrumentId, instrumentsById.get(instrumentId), pricesById.get(instrumentId)))
    .filter((position) => position.quantity !== 0)
    .sort((first, second) => (first.ticker ?? '').localeCompare(second.ticker ?? ''));

  // Full cash, reserved included: a NEW order hasn't spent anything yet.
  const totalValue = positions.reduce(
    (total, position) => (position.marketValue === null ? total : total.plus(position.marketValue)),
    cash,
  );

  return { totalValue, availableCash, positions };
}
