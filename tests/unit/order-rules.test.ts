import Decimal from 'decimal.js';
import type { CashBalance, ShareBalance } from '../../src/domain/balance';
import { InvalidOrderError } from '../../src/domain/errors';
import { findShortfall, priceOrder, sharesFromAmount, statusForAccepted } from '../../src/domain/order-rules';

const PAMP_CLOSE = new Decimal('925.85');

describe('sharesFromAmount (O2)', () => {
  it('rounds down to whole shares', () => {
    expect(sharesFromAmount(new Decimal('10000'), PAMP_CLOSE)).toBe(10);
  });

  it('is exact where floats undercount: $12,036.05 of PAMP is 13 shares', () => {
    expect(Math.floor(12036.05 / 925.85)).toBe(12);
    expect(sharesFromAmount(new Decimal('12036.05'), PAMP_CLOSE)).toBe(13);
  });

  it('gives 0 when the amount does not reach one share', () => {
    expect(sharesFromAmount(new Decimal('500'), PAMP_CLOSE)).toBe(0);
  });
});

describe('priceOrder', () => {
  const base = { userId: 1, instrumentId: 47, side: 'BUY' } as const;

  it('MARKET by amount converts at the close (O-s1)', () => {
    const priced = priceOrder({ ...base, type: 'MARKET', amount: new Decimal('10000') }, PAMP_CLOSE);
    expect(priced).toEqual({ outcome: 'priced', size: 10, price: PAMP_CLOSE });
  });

  it('LIMIT by amount converts at the limit price (O-s1)', () => {
    const limitPrice = new Decimal('900');
    const priced = priceOrder({ ...base, type: 'LIMIT', amount: new Decimal('10000'), price: limitPrice }, null);
    expect(priced).toEqual({ outcome: 'priced', size: 11, price: limitPrice });
  });

  it('MARKET without a close is rejected with no price; size is unknown for an amount (O-s3)', () => {
    expect(priceOrder({ ...base, type: 'MARKET', amount: new Decimal('10000') }, null)).toEqual({
      outcome: 'rejected',
      size: null,
      price: null,
      reason: 'NO_MARKET_PRICE',
    });
    expect(priceOrder({ ...base, type: 'MARKET', size: 5 }, null)).toMatchObject({
      size: 5,
      reason: 'NO_MARKET_PRICE',
    });
  });

  it('an amount worth more shares than an INT can hold is an invalid request', () => {
    const request = { ...base, type: 'LIMIT', amount: new Decimal('99999999.99'), price: new Decimal('0.01') } as const;
    expect(() => priceOrder(request, null)).toThrow(InvalidOrderError);
  });

  it('an amount too small for one share is rejected with size 0 (O-s2)', () => {
    expect(priceOrder({ ...base, type: 'MARKET', amount: new Decimal('500') }, PAMP_CLOSE)).toEqual({
      outcome: 'rejected',
      size: 0,
      price: PAMP_CLOSE,
      reason: 'ZERO_SHARES',
    });
  });
});

describe('findShortfall (O5)', () => {
  const cashBalance: CashBalance = {
    cash: new Decimal('753000'),
    reservedCash: new Decimal('125500'),
    availableCash: new Decimal('627500'),
  };
  const shareBalance: ShareBalance = { quantity: 40, reservedQuantity: 0, availableQuantity: 40 };

  it('a BUY may spend exactly the available cash, not one cent more', () => {
    expect(findShortfall('BUY', 1, new Decimal('627500'), cashBalance, shareBalance)).toBeNull();
    expect(findShortfall('BUY', 1, new Decimal('627500.01'), cashBalance, shareBalance)).toBe('INSUFFICIENT_CASH');
  });

  it('a SELL may sell the available shares, not one more', () => {
    expect(findShortfall('SELL', 40, PAMP_CLOSE, cashBalance, shareBalance)).toBeNull();
    expect(findShortfall('SELL', 41, PAMP_CLOSE, cashBalance, shareBalance)).toBe('INSUFFICIENT_SHARES');
  });
});

describe('statusForAccepted (O3 · O4)', () => {
  it('MARKET fills and LIMIT waits', () => {
    expect(statusForAccepted('MARKET')).toBe('FILLED');
    expect(statusForAccepted('LIMIT')).toBe('NEW');
  });
});
