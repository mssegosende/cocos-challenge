import Decimal from 'decimal.js';
import { computeCashBalance, computeShareBalance, fullLedger, type LedgerOrder } from '../../src/domain/balance';
import { BMA, METR, PAMP, userOneOrders } from '../fixtures/seed';

describe('computeCashBalance (S-s1 · S-s2)', () => {
  it('gives the expected numbers for user 1', () => {
    const balance = computeCashBalance(fullLedger(userOneOrders));
    expect(balance.cash.toFixed(2)).toBe('753000.00');
    expect(balance.reservedCash.toFixed(2)).toBe('125500.00');
    expect(balance.availableCash.toFixed(2)).toBe('627500.00');
  });
});

describe('computeShareBalance (S-s2)', () => {
  it('counts FILLED buys and sells only', () => {
    expect(computeShareBalance(fullLedger(userOneOrders), PAMP).quantity).toBe(40);
    expect(computeShareBalance(fullLedger(userOneOrders), METR).quantity).toBe(500);
  });

  it('keeps the inconsistent seed position as-is (BMA −10)', () => {
    expect(computeShareBalance(fullLedger(userOneOrders), BMA)).toEqual({
      quantity: -10,
      reservedQuantity: 0,
      availableQuantity: -10,
    });
  });

  it('a LIMIT SELL in NEW reserves shares', () => {
    const withPendingSell: LedgerOrder[] = [
      ...userOneOrders,
      { instrumentId: PAMP, side: 'SELL', size: 15, price: new Decimal('990'), status: 'NEW' },
    ];
    expect(computeShareBalance(fullLedger(withPendingSell), PAMP)).toEqual({
      quantity: 40,
      reservedQuantity: 15,
      availableQuantity: 25,
    });
  });
});
