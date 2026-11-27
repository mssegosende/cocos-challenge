import Decimal from 'decimal.js';

const ONE_HUNDRED = new Decimal(100);

// Without both prices there is no return: null, never an invented 0.
export function percentChange(current: Decimal | null, reference: Decimal | null): Decimal | null {
  if (current === null || reference === null || reference.isZero()) {
    return null;
  }
  return current.dividedBy(reference).minus(1).times(ONE_HUNDRED);
}
