import Decimal from 'decimal.js';
import { computeCashBalance, foldFilled, shareBalanceOf, type FilledPosition, type Ledger } from './balance';
import { percentChange } from './returns';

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

// ARS only moves through CASH_IN/CASH_OUT, so keeping the instruments of FILLED BUY and SELL leaves it out.
export function tradedInstrumentIds(ledger: Ledger): number[] {
  return [...foldFilled(ledger.opening, ledger.orders).positions.keys()];
}

// Sells don't change it: they realize part of the position at the price it was bought.
function averageOf(position: FilledPosition | undefined): Decimal | null {
  return position === undefined || position.boughtShares === 0
    ? null
    : position.boughtValue.dividedBy(position.boughtShares);
}

export function averageBuyPrice(ledger: Ledger, instrumentId: number): Decimal | null {
  return averageOf(foldFilled(ledger.opening, ledger.orders).positions.get(instrumentId));
}

export function buildPortfolio(ledger: Ledger, instruments: InstrumentInfo[], latestPrices: LatestPrice[]): Portfolio {
  const { cash, availableCash } = computeCashBalance(ledger);
  const filled = foldFilled(ledger.opening, ledger.orders);
  const instrumentsById = new Map(instruments.map((instrument) => [instrument.id, instrument]));
  const pricesById = new Map(latestPrices.map((latestPrice) => [latestPrice.instrumentId, latestPrice]));

  const positions = [...filled.positions.entries()]
    .map(([instrumentId, filledPosition]): Position => {
      const { quantity, availableQuantity } = shareBalanceOf(filled, ledger.orders, instrumentId);
      const avgPrice = averageOf(filledPosition);
      const latestPrice = pricesById.get(instrumentId);
      const lastPrice = latestPrice?.close ?? null;
      const instrument = instrumentsById.get(instrumentId);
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
    })
    .filter((position) => position.quantity !== 0)
    // The id breaks ties: the order positions are found in depends on how the ledger was loaded.
    .sort(
      (first, second) =>
        (first.ticker ?? '').localeCompare(second.ticker ?? '') || first.instrumentId - second.instrumentId,
    );

  // Full cash, reserved included: a NEW order hasn't spent anything yet.
  const totalValue = positions.reduce(
    (total, position) => (position.marketValue === null ? total : total.plus(position.marketValue)),
    cash,
  );

  return { totalValue, availableCash, positions };
}
