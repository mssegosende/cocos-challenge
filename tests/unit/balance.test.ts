import Decimal from 'decimal.js';
import { computeCashBalance, computeShareBalance, type LedgerOrder } from '../../src/domain/balance';

const ARS = 66;
const METR = 54;
const BMA = 31;
const PAMP = 47;
const LOMA = 45;

// The 11 orders of user 1 in db/database.sql, every status included.
const userOneOrders: LedgerOrder[] = [
  { instrumentId: ARS, side: 'CASH_IN', size: 1000000, price: new Decimal('1'), status: 'FILLED' },
  { instrumentId: PAMP, side: 'BUY', size: 50, price: new Decimal('930'), status: 'FILLED' },
  { instrumentId: PAMP, side: 'BUY', size: 50, price: new Decimal('920'), status: 'CANCELLED' },
  { instrumentId: PAMP, side: 'SELL', size: 10, price: new Decimal('940'), status: 'FILLED' },
  { instrumentId: LOMA, side: 'BUY', size: 50, price: new Decimal('710'), status: 'NEW' },
  { instrumentId: PAMP, side: 'SELL', size: 100, price: new Decimal('950'), status: 'REJECTED' },
  { instrumentId: BMA, side: 'BUY', size: 60, price: new Decimal('1500'), status: 'NEW' },
  { instrumentId: ARS, side: 'CASH_OUT', size: 100000, price: new Decimal('1'), status: 'FILLED' },
  { instrumentId: BMA, side: 'BUY', size: 20, price: new Decimal('1540'), status: 'FILLED' },
  { instrumentId: METR, side: 'BUY', size: 500, price: new Decimal('250'), status: 'FILLED' },
  { instrumentId: BMA, side: 'SELL', size: 30, price: new Decimal('1530'), status: 'FILLED' },
];

describe('computeCashBalance (S-s1 · S-s2)', () => {
  it('gives the expected numbers for user 1', () => {
    const balance = computeCashBalance(userOneOrders);
    expect(balance.cash.toFixed(2)).toBe('753000.00');
    expect(balance.reservedCash.toFixed(2)).toBe('125500.00');
    expect(balance.availableCash.toFixed(2)).toBe('627500.00');
  });
});

describe('computeShareBalance (S-s2)', () => {
  it('counts FILLED buys and sells only', () => {
    expect(computeShareBalance(userOneOrders, PAMP).quantity).toBe(40);
    expect(computeShareBalance(userOneOrders, METR).quantity).toBe(500);
  });

  it('keeps the inconsistent seed position as-is (BMA −10)', () => {
    expect(computeShareBalance(userOneOrders, BMA)).toEqual({ quantity: -10, reservedQuantity: 0, availableQuantity: -10 });
  });

  it('a LIMIT SELL in NEW reserves shares', () => {
    const withPendingSell: LedgerOrder[] = [
      ...userOneOrders,
      { instrumentId: PAMP, side: 'SELL', size: 15, price: new Decimal('990'), status: 'NEW' },
    ];
    expect(computeShareBalance(withPendingSell, PAMP)).toEqual({ quantity: 40, reservedQuantity: 15, availableQuantity: 25 });
  });
});
