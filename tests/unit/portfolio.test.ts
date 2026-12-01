import Decimal from 'decimal.js';
import { fullLedger, type LedgerOrder } from '../../src/domain/balance';
import { averageBuyPrice, buildPortfolio, type Position } from '../../src/domain/portfolio';
import { ARS, BMA, METR, PAMP, userOneInstruments, userOneLatestPrices, userOneOrders } from '../fixtures/seed';

function formatPosition(position: Position) {
  const twoDecimals = (value: Decimal | null) => (value === null ? null : value.toFixed(2));
  return {
    ticker: position.ticker,
    quantity: position.quantity,
    availableQuantity: position.availableQuantity,
    avgPrice: twoDecimals(position.avgPrice),
    lastPrice: twoDecimals(position.lastPrice),
    marketValue: twoDecimals(position.marketValue),
    gain: twoDecimals(position.gain),
    totalReturnPct: twoDecimals(position.totalReturnPct),
    dailyReturnPct: twoDecimals(position.dailyReturnPct),
  };
}

describe('averageBuyPrice (S-s4)', () => {
  const orders: LedgerOrder[] = [
    { instrumentId: PAMP, side: 'BUY', size: 10, price: new Decimal('100'), status: 'FILLED' },
    { instrumentId: PAMP, side: 'BUY', size: 30, price: new Decimal('200'), status: 'FILLED' },
    { instrumentId: PAMP, side: 'BUY', size: 99, price: new Decimal('999'), status: 'NEW' },
  ];

  it('weights FILLED buys by size', () => {
    expect(averageBuyPrice(fullLedger(orders), PAMP)?.toFixed(2)).toBe('175.00');
  });

  it('sells do not change it', () => {
    const withSell: LedgerOrder[] = [
      ...orders,
      { instrumentId: PAMP, side: 'SELL', size: 20, price: new Decimal('500'), status: 'FILLED' },
    ];
    expect(averageBuyPrice(fullLedger(withSell), PAMP)?.toFixed(2)).toBe('175.00');
  });
});

describe('buildPortfolio', () => {
  it('gives the expected numbers for user 1 (P-s1 · P-s2 · P-s3)', () => {
    const portfolio = buildPortfolio(fullLedger(userOneOrders), userOneInstruments, userOneLatestPrices);

    expect(portfolio.totalValue.toFixed(2)).toBe('889756.00');
    expect(portfolio.availableCash.toFixed(2)).toBe('627500.00');
    expect(portfolio.positions.map(formatPosition)).toEqual([
      {
        ticker: 'BMA',
        quantity: -10,
        availableQuantity: -10,
        avgPrice: '1540.00',
        lastPrice: '1502.80',
        marketValue: '-15028.00',
        gain: null,
        totalReturnPct: null,
        dailyReturnPct: '-1.15',
      },
      {
        ticker: 'METR',
        quantity: 500,
        availableQuantity: 500,
        avgPrice: '250.00',
        lastPrice: '229.50',
        marketValue: '114750.00',
        gain: '-10250.00',
        totalReturnPct: '-8.20',
        dailyReturnPct: '-1.08',
      },
      {
        ticker: 'PAMP',
        quantity: 40,
        availableQuantity: 40,
        avgPrice: '930.00',
        lastPrice: '925.85',
        marketValue: '37034.00',
        gain: '-166.00',
        totalReturnPct: '-0.45',
        dailyReturnPct: '0.44',
      },
    ]);
  });

  it('a negative seed position shows its value but no return (P-s4)', () => {
    const portfolio = buildPortfolio(fullLedger(userOneOrders), userOneInstruments, userOneLatestPrices);
    const bma = portfolio.positions.find((position) => position.instrumentId === BMA);

    expect(bma?.marketValue?.toFixed(2)).toBe('-15028.00');
    expect(bma?.gain).toBeNull();
    expect(bma?.totalReturnPct).toBeNull();
  });

  it('never lists ARS, or a position sold to 0', () => {
    const soldOut: LedgerOrder[] = [
      { instrumentId: ARS, side: 'CASH_IN', size: 1000, price: new Decimal('1'), status: 'FILLED' },
      { instrumentId: METR, side: 'BUY', size: 2, price: new Decimal('250'), status: 'FILLED' },
      { instrumentId: METR, side: 'SELL', size: 2, price: new Decimal('260'), status: 'FILLED' },
    ];

    const portfolio = buildPortfolio(fullLedger(soldOut), userOneInstruments, userOneLatestPrices);

    expect(portfolio.positions).toEqual([]);
    expect(portfolio.totalValue.toFixed(2)).toBe('1020.00');
  });

  it('without a price: nulls, and the position adds nothing to the total', () => {
    const orders: LedgerOrder[] = [
      { instrumentId: ARS, side: 'CASH_IN', size: 1000, price: new Decimal('1'), status: 'FILLED' },
      { instrumentId: PAMP, side: 'BUY', size: 1, price: new Decimal('900'), status: 'FILLED' },
    ];

    const portfolio = buildPortfolio(fullLedger(orders), userOneInstruments, []);

    expect(portfolio.totalValue.toFixed(2)).toBe('100.00');
    expect(formatPosition(portfolio.positions[0])).toMatchObject({
      lastPrice: null,
      marketValue: null,
      gain: null,
      totalReturnPct: null,
      dailyReturnPct: null,
    });
  });

  it('without a previous close: no daily return', () => {
    const orders: LedgerOrder[] = [
      { instrumentId: PAMP, side: 'BUY', size: 1, price: new Decimal('900'), status: 'FILLED' },
    ];
    const prices = [{ instrumentId: PAMP, close: new Decimal('925.85'), previousClose: null }];

    const [position] = buildPortfolio(fullLedger(orders), userOneInstruments, prices).positions;

    expect(position.dailyReturnPct).toBeNull();
    expect(position.totalReturnPct?.toFixed(2)).toBe('2.87');
  });
});
