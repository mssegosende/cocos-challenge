import Decimal from 'decimal.js';
import {
  computeCashBalance,
  computeShareBalance,
  emptyFilledTotals,
  foldFilled,
  fullLedger,
  type Ledger,
  type LedgerOrder,
} from '../../src/domain/balance';
import type { OrderSide, OrderStatus } from '../../src/domain/order';
import { averageBuyPrice, buildPortfolio, tradedInstrumentIds, type Portfolio } from '../../src/domain/portfolio';
import { ARS, BMA, METR, PAMP, userOneInstruments, userOneLatestPrices, userOneOrders } from '../fixtures/seed';

const TRADED = [PAMP, METR, BMA];
const SEQUENCE_COUNT = 200;
const SEQUENCE_LENGTH = 40;

// mulberry32: a fixed seed gives the same sequences on every run, and a failure names the seed to replay it.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<Item>(random: () => number, items: Item[]): Item {
  return items[Math.floor(random() * items.length)];
}

function randomPrice(random: () => number): Decimal {
  // Whole cents, as NUMERIC(10,2) stores them.
  return new Decimal(1 + Math.floor(random() * 200_000)).dividedBy(100);
}

function randomStatus(random: () => number): OrderStatus {
  const roll = random();
  return roll < 0.5 ? 'FILLED' : roll < 0.7 ? 'NEW' : roll < 0.85 ? 'REJECTED' : 'CANCELLED';
}

interface GeneratedSequence {
  seed: number;
  orders: LedgerOrder[];
  soldOutAndRebought: boolean;
  wentNegative: boolean;
  cashedOut: boolean;
}

function generateSequence(seed: number): GeneratedSequence {
  const random = seededRandom(seed);
  const orders: LedgerOrder[] = [];
  const held = new Map<number, number>();
  const sequence = { seed, orders, soldOutAndRebought: false, wentNegative: false, cashedOut: false };

  const push = (order: LedgerOrder) => {
    orders.push(order);
    if (order.status === 'FILLED' && (order.side === 'BUY' || order.side === 'SELL')) {
      const quantity = (held.get(order.instrumentId) ?? 0) + (order.side === 'BUY' ? order.size : -order.size);
      held.set(order.instrumentId, quantity);
      sequence.wentNegative ||= quantity < 0;
    }
    sequence.cashedOut ||= order.status === 'FILLED' && order.side === 'CASH_OUT';
  };

  while (orders.length < SEQUENCE_LENGTH) {
    const roll = random();
    const heldInstrument = TRADED.find((instrumentId) => (held.get(instrumentId) ?? 0) > 0);
    if (roll < 0.12) {
      const side: OrderSide = random() < 0.6 ? 'CASH_IN' : 'CASH_OUT';
      const size = 1 + Math.floor(random() * 500_000);
      push({ instrumentId: ARS, side, size, price: new Decimal(1), status: randomStatus(random) });
    } else if (roll < 0.22 && heldInstrument !== undefined) {
      // The whole position out, then a new buy at another price: the average must keep the old buys (S-s4).
      const size = held.get(heldInstrument) ?? 0;
      push({ instrumentId: heldInstrument, side: 'SELL', size, price: randomPrice(random), status: 'FILLED' });
      push({
        instrumentId: heldInstrument,
        side: 'BUY',
        size: 1 + Math.floor(random() * 100),
        price: randomPrice(random),
        status: 'FILLED',
      });
      sequence.soldOutAndRebought = true;
    } else {
      // Sells aren't capped at the position, so some go negative, like BMA −10 in the seed.
      push({
        instrumentId: pick(random, TRADED),
        side: random() < 0.55 ? 'BUY' : 'SELL',
        size: 1 + Math.floor(random() * 200),
        price: randomPrice(random),
        status: randomStatus(random),
      });
    }
  }
  return sequence;
}

// What the store loads with a snapshot taken after the first `cut` orders: the snapshot (built in two steps, as
// successive orders advance it), every NEW order, and the FILLED orders after the cut.
function snapshotLedger(orders: LedgerOrder[], cut: number): Ledger {
  const halfway = Math.floor(cut / 2);
  const opening = foldFilled(foldFilled(emptyFilledTotals(), orders.slice(0, halfway)), orders.slice(halfway, cut));
  return {
    opening,
    orders: [
      ...orders.filter((order) => order.status === 'NEW'),
      ...orders.slice(cut).filter((order) => order.status === 'FILLED'),
    ],
  };
}

function exactPortfolio(portfolio: Portfolio) {
  const exact = (value: Decimal | null) => (value === null ? null : value.toFixed());
  return {
    totalValue: exact(portfolio.totalValue),
    availableCash: exact(portfolio.availableCash),
    positions: portfolio.positions.map((position) => ({
      ...position,
      avgPrice: exact(position.avgPrice),
      lastPrice: exact(position.lastPrice),
      marketValue: exact(position.marketValue),
      gain: exact(position.gain),
      totalReturnPct: exact(position.totalReturnPct),
      dailyReturnPct: exact(position.dailyReturnPct),
    })),
  };
}

// Every figure at full precision (toFixed() with no argument): equal here means equal to the cent and beyond.
function describeBalances(ledger: Ledger) {
  const cash = computeCashBalance(ledger);
  return {
    cash: cash.cash.toFixed(),
    reservedCash: cash.reservedCash.toFixed(),
    availableCash: cash.availableCash.toFixed(),
    tradedInstrumentIds: [...tradedInstrumentIds(ledger)].sort((first, second) => first - second),
    shares: [...TRADED, ARS].map((instrumentId) => computeShareBalance(ledger, instrumentId)),
    averageBuyPrices: TRADED.map((instrumentId) => averageBuyPrice(ledger, instrumentId)?.toFixed() ?? null),
    portfolio: exactPortfolio(buildPortfolio(ledger, userOneInstruments, userOneLatestPrices)),
  };
}

function expectEveryCutMatches(seed: number, orders: LedgerOrder[]): void {
  const full = describeBalances(fullLedger(orders));
  for (let cut = 0; cut <= orders.length; cut += 1) {
    expect({ seed, cut, ...describeBalances(snapshotLedger(orders, cut)) }).toEqual({ seed, cut, ...full });
  }
}

const sequences = Array.from({ length: SEQUENCE_COUNT }, (_unused, index) => generateSequence(index + 1));

describe('balance snapshot · equal to the full history', () => {
  it('the generated sequences include every case that matters', () => {
    expect(sequences.filter((sequence) => sequence.soldOutAndRebought).length).toBeGreaterThan(50);
    expect(sequences.filter((sequence) => sequence.wentNegative).length).toBeGreaterThan(50);
    expect(sequences.filter((sequence) => sequence.cashedOut).length).toBeGreaterThan(50);
    const statuses = new Set(sequences.flatMap((sequence) => sequence.orders.map((order) => order.status)));
    expect([...statuses].sort()).toEqual(['CANCELLED', 'FILLED', 'NEW', 'REJECTED']);
  });

  it('user 1 of the seed (BMA −10 included), at every cut', () => {
    expectEveryCutMatches(0, userOneOrders);
  });

  it(`${SEQUENCE_COUNT} generated sequences of ${SEQUENCE_LENGTH} orders, at every cut, first and last included`, () => {
    for (const sequence of sequences) {
      expectEveryCutMatches(sequence.seed, sequence.orders);
    }
  });

  it('selling the whole position and buying again keeps the old buys in the average (S-s4)', () => {
    const orders: LedgerOrder[] = [
      { instrumentId: PAMP, side: 'BUY', size: 10, price: new Decimal('100'), status: 'FILLED' },
      { instrumentId: PAMP, side: 'SELL', size: 10, price: new Decimal('150'), status: 'FILLED' },
      { instrumentId: PAMP, side: 'BUY', size: 10, price: new Decimal('300'), status: 'FILLED' },
    ];

    expect(averageBuyPrice(fullLedger(orders), PAMP)?.toFixed(2)).toBe('200.00');
    expect(averageBuyPrice(snapshotLedger(orders, 2), PAMP)?.toFixed(2)).toBe('200.00');
  });
});
